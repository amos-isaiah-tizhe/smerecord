/**
 * controllers/authController.js
 *
 * Controllers contain the actual logic for each route.
 * They receive the request (req), do the work, and send a response (res).
 *
 * Think of routes as signposts — they point to controllers.
 * Controllers are where the actual work happens.
 */

const User         = require('../models/User');
const RecordBook   = require('../models/RecordBook');
const { generateToken, generateSecureToken, successResponse, errorResponse, escapeRegex } = require('../utils/helpers');
const { checkEmail } = require('../utils/emailCheck');
const { normalise: normaliseBusinessName, isTaken: isBusinessTaken, suggest: suggestBusinessNames } = require('../utils/businessName');
const { sendVerificationEmail, sendPasswordResetEmail, notifyPasswordChanged } = require('../utils/mailer');

// ─────────────────────────────────────────
// REGISTER
// POST /api/auth/register
// ─────────────────────────────────────────
const register = async (req, res) => {
  try {
    // req.body contains the JSON data the frontend sent
    const { fullName, businessName, email, password } = req.body;

    // 1. Is the email real? (format, throwaway domains, can the domain receive mail)
    const emailCheck = await checkEmail(email);
    if (!emailCheck.ok) {
      return res.status(400).json({ success: false, code: 'EMAIL_INVALID', message: emailCheck.message, suggestion: emailCheck.suggestion });
    }

    // 2. Already registered?
    const emailExists = await User.findOne({ email: emailCheck.email });
    if (emailExists) {
      return errorResponse(res, 'An account with this email already exists');
    }

    // 3. Business name must be unique (ignoring capital letters and extra spaces)
    const cleanBusiness = normaliseBusinessName(businessName);
    if (await isBusinessTaken(cleanBusiness)) {
      return res.status(409).json({
        success: false,
        code: 'BUSINESS_NAME_TAKEN',
        message: 'This business name is already registered. Please change it, or choose one of the suggestions.',
        suggestions: await suggestBusinessNames(cleanBusiness),
      });
    }

    // Generate email verification token
    const verificationToken  = generateSecureToken();
    const tokenExpiry        = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    // Create the user
    // Note: the pre-save hook in User.js will hash passwordHash automatically
    const user = await User.create({
      fullName,
      businessName: cleanBusiness,
      email: emailCheck.email,
      passwordHash:            password,   // will be hashed by pre-save hook
      verificationToken,
      verificationTokenExpiry: tokenExpiry
    });

    // Automatically create a default record book for the new user
    await RecordBook.create({
      userId:   user._id,
      name:     cleanBusiness + ' — Main Book',
      currency: 'NGN'
    });

    let emailSent = false;
    // Send verification email — only in production
    // In development, auto-verify the user so you can test without email
    if (process.env.NODE_ENV === 'production') {
      // The account exists either way. If the email fails we say so, and the
      // user can ask for another one from the login page.
      try {
        await sendVerificationEmail(user, verificationToken);
        emailSent = true;
      } catch (err) {
        console.error('❌ Verification email failed:', err.message);
      }
    } else {
      // Dev mode: auto-verify immediately so you don't need to click a link
      user.isVerified          = true;
      user.verificationToken   = undefined;
      user.verificationTokenExpiry = undefined;
      await user.save();
      console.log('✅ Dev mode: user auto-verified:', user.email);
    }

    const isProd = process.env.NODE_ENV === 'production';
    if (isProd) {
      // Not logged in yet: the account only opens once the email link is clicked
      return successResponse(res, {
        requiresVerification: true,
        emailSent
      }, emailSent
        ? 'Check your email to verify your account.'
        : 'Account created, but we could not send the verification email. Use "Resend verification email" below.',
      201);
    }

    const token = generateToken(user._id);
    return successResponse(res, { token, user: user.toPublicJSON() }, 'Registration successful!', 201);

  } catch (error) {
    console.error('Register error:', error);
    return errorResponse(res, error.message || 'Registration failed', 500);
  }
};

// ─────────────────────────────────────────
// LOGIN
// POST /api/auth/login
// ─────────────────────────────────────────
const login = async (req, res) => {
  try {
    const { businessName, password } = req.body;

    // Find user by business name
    // We use .select('+passwordHash') because passwordHash has select:false in the schema
    const user = await User.findOne({
      businessName: { $regex: new RegExp(`^${escapeRegex(businessName)}$`, 'i') }
    }).select('+passwordHash');

    if (!user) {
      // Use a generic message — don't tell attacker which field is wrong
      return errorResponse(res, 'Invalid business name or password', 401);
    }

    // Compare provided password with stored hash
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return errorResponse(res, 'Invalid business name or password', 401);
    }

    // In production, block users who have not verified their email address.
    // In dev mode this check is skipped because register() auto-verifies the
    // user so you can test without clicking an email link.
    if (process.env.NODE_ENV === 'production' && !user.isVerified) {
      return res.status(403).json({
        success: false,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Please verify your email before logging in. Check your inbox (and spam) for the verification link.'
      });
    }

    // Block suspended accounts
    if (user.isSuspended) {
      return errorResponse(res, 'This account has been suspended. Please contact support.', 403);
    }

    // Generate a JWT token
    const token = generateToken(user._id);

    return successResponse(res, {
      token,
      user: user.toPublicJSON()
    }, 'Login successful');

  } catch (error) {
    console.error('Login error:', error);
    return errorResponse(res, 'Login failed. Please try again.', 500);
  }
};

// ─────────────────────────────────────────
// VERIFY EMAIL
// GET /api/auth/check-email?email=...   (format, throwaway domains, mail server exists)
const checkEmailAvailability = async (req, res) => {
  const r = await checkEmail(req.query.email);
  return res.json({ success: true, data: { valid: r.ok, message: r.message, suggestion: r.suggestion } });
};

// GET /api/auth/check-business?name=...   (is the name free? if not, some ideas)
const checkBusinessName = async (req, res) => {
  try {
    const name = normaliseBusinessName(req.query.name);
    if (name.length < 2 || name.length > 100) {
      return res.json({ success: true, data: { available: false, message: 'Business name must be 2 to 100 characters.', suggestions: [] } });
    }
    if (await isBusinessTaken(name)) {
      return res.json({ success: true, data: { available: false, message: 'This business name is already registered.', suggestions: await suggestBusinessNames(name) } });
    }
    return res.json({ success: true, data: { available: true, message: 'Business name is available.', suggestions: [] } });
  } catch (error) {
    return errorResponse(res, 'Could not check the name right now', 500);
  }
};

// POST /api/auth/resend-verification  { businessName, password }
// Needs the right password, so nobody can use it to send mail to strangers.
const resendVerification = async (req, res) => {
  try {
    const { businessName, password } = req.body;
    const user = businessName && password && await User.findOne({
      businessName: { $regex: new RegExp(`^${escapeRegex(businessName)}$`, 'i') }
    }).select('+passwordHash +verificationToken +verificationTokenExpiry');

    if (!user || !(await user.comparePassword(password))) {
      return errorResponse(res, 'Invalid business name or password', 401);
    }
    if (user.isVerified) {
      return successResponse(res, null, 'This email is already verified. You can log in.');
    }

    user.verificationToken       = generateSecureToken();
    user.verificationTokenExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save({ validateBeforeSave: false });

    try {
      await sendVerificationEmail(user, user.verificationToken);
    } catch (err) {
      console.error('❌ Verification email failed:', err.message);
      return errorResponse(res, 'We could not send the email right now. Please try again later.', 502);
    }
    return successResponse(res, null, 'Verification email sent. Please check your inbox and spam folder.');
  } catch (error) {
    console.error('Resend verification error:', error);
    return errorResponse(res, 'Could not resend the email', 500);
  }
};

// GET /api/auth/verify-email/:token
// ─────────────────────────────────────────
const verifyEmail = async (req, res) => {
  try {
    const { token } = req.params;

    // Find user with matching token that hasn't expired
    const user = await User.findOne({
      verificationToken:       token,
      verificationTokenExpiry: { $gt: Date.now() }  // $gt = greater than (not yet expired)
    }).select('+verificationToken +verificationTokenExpiry');

    if (!user) {
      return errorResponse(res, 'Verification link is invalid or has expired', 400);
    }

    // Mark as verified and clear the token
    user.isVerified              = true;
    user.verificationToken       = undefined;
    user.verificationTokenExpiry = undefined;
    await user.save();

    return successResponse(res, null, 'Email verified successfully! You can now log in.');

  } catch (error) {
    return errorResponse(res, 'Email verification failed', 500);
  }
};

// ─────────────────────────────────────────
// FORGOT PASSWORD
// POST /api/auth/forgot-password
// ─────────────────────────────────────────
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    const user = await User.findOne({ email: email.toLowerCase() });

    // Don't reveal if the email exists or not (security best practice)
    if (!user) {
      return successResponse(res, null, 'If that email is registered, a reset link has been sent.');
    }

    const resetToken  = generateSecureToken();
    const tokenExpiry = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    user.resetPasswordToken  = resetToken;
    user.resetPasswordExpiry = tokenExpiry;
    await user.save({ validateBeforeSave: false });

    // Fire-and-forget — respond immediately, don't block on SMTP
    // If email fails, user can try again. Token is already saved in DB.
    sendPasswordResetEmail(user, resetToken)
      .catch(async (err) => {
        console.warn('⚠️  Password reset email failed:', err.message);
        // Clean up the token if email failed completely
        try {
          user.resetPasswordToken  = undefined;
          user.resetPasswordExpiry = undefined;
          await user.save({ validateBeforeSave: false });
        } catch (_) { /* ignore cleanup error */ }
      });

    return successResponse(res, null, 'Password reset link has been sent to your email.');

  } catch (error) {
    return errorResponse(res, 'Something went wrong. Please try again.', 500);
  }
};

// ─────────────────────────────────────────
// RESET PASSWORD
// POST /api/auth/reset-password/:token
// ─────────────────────────────────────────
const resetPassword = async (req, res) => {
  try {
    const { token }    = req.params;
    const { password } = req.body;

    const user = await User.findOne({
      resetPasswordToken:  token,
      resetPasswordExpiry: { $gt: Date.now() }
    }).select('+resetPasswordToken +resetPasswordExpiry');

    if (!user) {
      return errorResponse(res, 'Reset link is invalid or has expired', 400);
    }

    // Update the password (pre-save hook will hash it)
    user.passwordHash        = password;
    user.resetPasswordToken  = undefined;
    user.resetPasswordExpiry = undefined;
    await user.save();
    notifyPasswordChanged(user);

    return successResponse(res, null, 'Password reset successful. You can now log in.');

  } catch (error) {
    return errorResponse(res, 'Password reset failed', 500);
  }
};

// ─────────────────────────────────────────
// GET CURRENT USER (me)
// GET /api/auth/me
// Requires: JWT token in Authorization header
// ─────────────────────────────────────────
const getMe = async (req, res) => {
  // req.user is a plain lean object (set by the protect middleware).
  // We manually shape the public fields instead of calling toPublicJSON()
  // since that method only exists on full Mongoose document instances.
  const u = req.user;
  return successResponse(res, {
    user: {
      id:           u._id,
      fullName:     u.fullName,
      businessName: u.businessName,
      email:        u.email,
      currency:     u.currency,
      timezone:     u.timezone,
      isVerified:   u.isVerified,
      isSuspended:  u.isSuspended,
      createdAt:    u.createdAt
    }
  });
};

// ─────────────────────────────────────────
// UPDATE PROFILE
// PUT /api/auth/me
// ─────────────────────────────────────────
const updateProfile = async (req, res) => {
  try {
    const { fullName, businessName, email, currency, timezone } = req.body;

    // Build update object — only include fields that were sent
    const updates = {};
    if (fullName)     updates.fullName     = fullName;
    if (businessName) updates.businessName = businessName;
    if (email)        updates.email        = email.toLowerCase();
    if (currency)     updates.currency     = currency;
    if (timezone)     updates.timezone     = timezone;

    // Uniqueness checks — do these BEFORE the update so we return a clear
    // error message instead of a raw MongoDB E11000 duplicate-key crash.
    if (businessName) {
      const taken = await User.findOne({
        businessName: { $regex: new RegExp(`^${escapeRegex(businessName)}$`, 'i') },
        _id: { $ne: req.user._id }   // exclude the current user from the check
      });
      if (taken) return errorResponse(res, 'That business name is already taken', 400);
    }

    if (email) {
      const taken = await User.findOne({
        email: email.toLowerCase(),
        _id: { $ne: req.user._id }
      });
      if (taken) return errorResponse(res, 'That email is already registered to another account', 400);
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      updates,
      { new: true, runValidators: true }
    );

    return successResponse(res, { user: user.toPublicJSON() }, 'Profile updated');

  } catch (error) {
    return errorResponse(res, error.message || 'Update failed', 500);
  }
};

module.exports = {
  register,
  login,
  verifyEmail,
  resendVerification,
  checkEmailAvailability,
  checkBusinessName,
  forgotPassword,
  resetPassword,
  getMe,
  updateProfile
};
