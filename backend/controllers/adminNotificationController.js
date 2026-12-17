const Notification = require('../models/Notification');
const User = require('../models/User');

const sendNotification = async (req, res) => {
  const { message, type, recipientId } = req.body;
  try {
    if (recipientId === 'all') {
      const users = await User.find({});
      const notifications = users.map(user => ({
        message,
        type,
        recipient: user._id
      }));
      await Notification.insertMany(notifications);
      res.status(201).json({ message: 'Notifications sent to all users' });
    } else {
      const notification = await Notification.create({
        message,
        type,
        recipient: recipientId
      });
      res.status(201).json(notification);
    }
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { sendNotification };
