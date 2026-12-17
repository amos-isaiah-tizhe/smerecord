"""
Main FastAPI application for SMERecord backend.
"""

from fastapi import FastAPI, HTTPException, status, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from datetime import timedelta
import logging

from config import settings
from database import init_db, get_db
from models import User, Admin, RecordBook, Transaction, Category, Notification, ActivityLog
from schemas import (
    UserRegister, UserLogin, UserResponse, UserUpdate, Token,
    AdminLogin, AdminResponse, AdminToken,
    RecordBookCreate, RecordBookUpdate, RecordBookResponse,
    TransactionCreate, TransactionUpdate, TransactionResponse,
    CategoryCreate, CategoryUpdate, CategoryResponse,
    NotificationResponse,
    ReportSummary, MonthlyTrend, CategoryBreakdown,
    ActivityLogResponse
)
from auth import (
    hash_password, verify_password, create_access_token,
    get_current_user, get_current_admin
)

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Initialize FastAPI app
app = FastAPI(
    title="SMERecord API",
    description="Business ledger API for SMEs",
    version="2.0.0"
)

# Add CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize database on startup
@app.on_event("startup")
async def startup_event():
    """Initialize database on application startup."""
    init_db()
    logger.info("Database initialized")


# ─── Health Check ───────────────────────────────────────────────────────────

@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {"ok": True, "ts": __import__("time").time()}


# ─── User Authentication ────────────────────────────────────────────────────

@app.post("/api/auth/register", response_model=dict)
async def register(user_data: UserRegister, db: Session = Depends(get_db)):
    """Register a new user."""
    # Check if user already exists
    existing_user = db.query(User).filter(
        (User.email == user_data.email) | (User.business_name == user_data.business_name)
    ).first()
    
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email or business name already exists"
        )
    
    # Create new user
    new_user = User(
        full_name=user_data.full_name,
        business_name=user_data.business_name,
        email=user_data.email,
        password_hash=hash_password(user_data.password)
    )
    
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    
    # Log activity
    activity = ActivityLog(
        user_id=new_user.id,
        action="register",
        description=f"User {new_user.business_name} registered",
        category="user"
    )
    db.add(activity)
    db.commit()
    
    return {
        "success": True,
        "message": "User registered successfully",
        "data": new_user.to_dict()
    }


@app.post("/api/auth/login", response_model=dict)
async def login(credentials: UserLogin, db: Session = Depends(get_db)):
    """User login."""
    user = db.query(User).filter(User.business_name == credentials.business_name).first()
    
    if not user or not verify_password(credentials.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials"
        )
    
    if user.is_suspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is suspended"
        )
    
    # Create access token
    access_token = create_access_token(
        data={"sub": user.id},
        expires_delta=timedelta(minutes=settings.access_token_expire_minutes)
    )
    
    # Log activity
    activity = ActivityLog(
        user_id=user.id,
        action="login",
        description=f"User {user.business_name} logged in",
        category="user"
    )
    db.add(activity)
    db.commit()
    
    return {
        "success": True,
        "message": "Login successful",
        "data": {
            "access_token": access_token,
            "token_type": "bearer",
            "user": user.to_dict()
        }
    }


@app.get("/api/auth/me", response_model=dict)
async def get_current_user_info(current_user: User = Depends(get_current_user)):
    """Get current user information."""
    return {
        "success": True,
        "data": current_user.to_dict()
    }


@app.put("/api/auth/me", response_model=dict)
async def update_user_preferences(
    user_update: UserUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Update user preferences (currency, timezone)."""
    if user_update.currency:
        current_user.currency = user_update.currency
    if user_update.timezone:
        current_user.timezone = user_update.timezone
    
    db.commit()
    db.refresh(current_user)
    
    return {
        "success": True,
        "message": "Preferences updated",
        "data": current_user.to_dict()
    }


# ─── Record Books ───────────────────────────────────────────────────────────

@app.get("/api/books", response_model=dict)
async def list_books(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List all record books for the current user."""
    books = db.query(RecordBook).filter(RecordBook.user_id == current_user.id).all()
    return {
        "success": True,
        "data": [book.to_dict() for book in books]
    }


@app.post("/api/books", response_model=dict)
async def create_book(
    book_data: RecordBookCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Create a new record book."""
    new_book = RecordBook(
        user_id=current_user.id,
        name=book_data.name,
        description=book_data.description or ""
    )
    
    db.add(new_book)
    db.commit()
    db.refresh(new_book)
    
    return {
        "success": True,
        "message": "Record book created",
        "data": new_book.to_dict()
    }


@app.put("/api/books/{book_id}", response_model=dict)
async def update_book(
    book_id: str,
    book_data: RecordBookUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Update a record book."""
    book = db.query(RecordBook).filter(
        (RecordBook.id == book_id) & (RecordBook.user_id == current_user.id)
    ).first()
    
    if not book:
        raise HTTPException(status_code=404, detail="Record book not found")
    
    if book_data.name:
        book.name = book_data.name
    if book_data.description is not None:
        book.description = book_data.description
    
    db.commit()
    db.refresh(book)
    
    return {
        "success": True,
        "message": "Record book updated",
        "data": book.to_dict()
    }


@app.delete("/api/books/{book_id}", response_model=dict)
async def delete_book(
    book_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Delete a record book."""
    book = db.query(RecordBook).filter(
        (RecordBook.id == book_id) & (RecordBook.user_id == current_user.id)
    ).first()
    
    if not book:
        raise HTTPException(status_code=404, detail="Record book not found")
    
    db.delete(book)
    db.commit()
    
    return {
        "success": True,
        "message": "Record book deleted"
    }


# ─── Transactions ───────────────────────────────────────────────────────────

@app.get("/api/transactions", response_model=dict)
async def list_transactions(
    book_id: str = None,
    skip: int = 0,
    limit: int = 100,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List transactions for the current user."""
    query = db.query(Transaction).filter(
        (Transaction.user_id == current_user.id) & (Transaction.is_deleted == False)
    )
    
    if book_id:
        query = query.filter(Transaction.book_id == book_id)
    
    transactions = query.order_by(Transaction.date.desc()).offset(skip).limit(limit).all()
    total = query.count()
    
    return {
        "success": True,
        "data": [tx.to_dict() for tx in transactions],
        "total": total
    }


@app.post("/api/transactions", response_model=dict)
async def create_transaction(
    tx_data: TransactionCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Create a new transaction."""
    # Verify book belongs to user
    book = db.query(RecordBook).filter(
        (RecordBook.id == tx_data.book_id) & (RecordBook.user_id == current_user.id)
    ).first()
    
    if not book:
        raise HTTPException(status_code=404, detail="Record book not found")
    
    new_tx = Transaction(
        user_id=current_user.id,
        book_id=tx_data.book_id,
        type=tx_data.type,
        amount=tx_data.amount,
        payment_method=tx_data.payment_method or "cash",
        category=tx_data.category or "Uncategorized",
        sub_category=tx_data.sub_category or "",
        description=tx_data.description or "",
        date=tx_data.date,
        reference_number=tx_data.reference_number or "",
        tags=",".join(tx_data.tags) if tx_data.tags else ""
    )
    
    db.add(new_tx)
    db.commit()
    db.refresh(new_tx)
    
    return {
        "success": True,
        "message": "Transaction created",
        "data": new_tx.to_dict()
    }


@app.put("/api/transactions/{tx_id}", response_model=dict)
async def update_transaction(
    tx_id: str,
    tx_data: TransactionUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Update a transaction."""
    tx = db.query(Transaction).filter(
        (Transaction.id == tx_id) & (Transaction.user_id == current_user.id)
    ).first()
    
    if not tx:
        raise HTTPException(status_code=404, detail="Transaction not found")
    
    if tx_data.type:
        tx.type = tx_data.type
    if tx_data.amount:
        tx.amount = tx_data.amount
    if tx_data.payment_method:
        tx.payment_method = tx_data.payment_method
    if tx_data.category:
        tx.category = tx_data.category
    if tx_data.sub_category is not None:
        tx.sub_category = tx_data.sub_category
    if tx_data.description is not None:
        tx.description = tx_data.description
    if tx_data.date:
        tx.date = tx_data.date
    if tx_data.reference_number is not None:
        tx.reference_number = tx_data.reference_number
    if tx_data.tags is not None:
        tx.tags = ",".join(tx_data.tags)
    
    db.commit()
    db.refresh(tx)
    
    return {
        "success": True,
        "message": "Transaction updated",
        "data": tx.to_dict()
    }


@app.delete("/api/transactions/{tx_id}", response_model=dict)
async def delete_transaction(
    tx_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Soft delete a transaction."""
    tx = db.query(Transaction).filter(
        (Transaction.id == tx_id) & (Transaction.user_id == current_user.id)
    ).first()
    
    if not tx:
        raise HTTPException(status_code=404, detail="Transaction not found")
    
    tx.is_deleted = True
    db.commit()
    
    return {
        "success": True,
        "message": "Transaction deleted"
    }


# ─── Categories ─────────────────────────────────────────────────────────────

@app.get("/api/categories", response_model=dict)
async def list_categories(
    type: str = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List categories for the current user."""
    query = db.query(Category).filter(Category.user_id == current_user.id)
    
    if type:
        query = query.filter(Category.type == type)
    
    categories = query.all()
    
    return {
        "success": True,
        "data": [cat.to_dict() for cat in categories]
    }


@app.post("/api/categories", response_model=dict)
async def create_category(
    cat_data: CategoryCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Create a new category."""
    new_cat = Category(
        user_id=current_user.id,
        name=cat_data.name,
        type=cat_data.type,
        color=cat_data.color or "#000000"
    )
    
    db.add(new_cat)
    db.commit()
    db.refresh(new_cat)
    
    return {
        "success": True,
        "message": "Category created",
        "data": new_cat.to_dict()
    }


@app.put("/api/categories/{cat_id}", response_model=dict)
async def update_category(
    cat_id: str,
    cat_data: CategoryUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Update a category."""
    cat = db.query(Category).filter(
        (Category.id == cat_id) & (Category.user_id == current_user.id)
    ).first()
    
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    
    if cat_data.name:
        cat.name = cat_data.name
    if cat_data.type:
        cat.type = cat_data.type
    if cat_data.color:
        cat.color = cat_data.color
    
    db.commit()
    db.refresh(cat)
    
    return {
        "success": True,
        "message": "Category updated",
        "data": cat.to_dict()
    }


@app.delete("/api/categories/{cat_id}", response_model=dict)
async def delete_category(
    cat_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Delete a category."""
    cat = db.query(Category).filter(
        (Category.id == cat_id) & (Category.user_id == current_user.id)
    ).first()
    
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    
    db.delete(cat)
    db.commit()
    
    return {
        "success": True,
        "message": "Category deleted"
    }


# ─── Reports ────────────────────────────────────────────────────────────────

@app.get("/api/reports/summary", response_model=dict)
async def get_summary_report(
    book_id: str = None,
    period: str = "month",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Get financial summary report."""
    from datetime import datetime, timedelta
    
    # Determine date range based on period
    now = datetime.utcnow()
    if period == "month":
        start_date = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif period == "year":
        start_date = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    else:  # week
        start_date = now - timedelta(days=now.weekday())
        start_date = start_date.replace(hour=0, minute=0, second=0, microsecond=0)
    
    query = db.query(Transaction).filter(
        (Transaction.user_id == current_user.id) &
        (Transaction.is_deleted == False) &
        (Transaction.date >= start_date)
    )
    
    if book_id:
        query = query.filter(Transaction.book_id == book_id)
    
    transactions = query.all()
    
    # Calculate totals
    total_income = sum(tx.amount for tx in transactions if tx.type == "income")
    total_expense = sum(tx.amount for tx in transactions if tx.type == "expense")
    
    cash_income = sum(tx.amount for tx in transactions if tx.type == "income" and tx.payment_method == "cash")
    bank_income = sum(tx.amount for tx in transactions if tx.type == "income" and tx.payment_method == "bank")
    cash_expense = sum(tx.amount for tx in transactions if tx.type == "expense" and tx.payment_method == "cash")
    bank_expense = sum(tx.amount for tx in transactions if tx.type == "expense" and tx.payment_method == "bank")
    
    return {
        "success": True,
        "data": {
            "totalIncome": total_income,
            "totalExpense": total_expense,
            "netBalance": total_income - total_expense,
            "cashIncome": cash_income,
            "bankIncome": bank_income,
            "cashExpense": cash_expense,
            "bankExpense": bank_expense,
            "cashOnHand": cash_income - cash_expense,
            "incomeCount": len([tx for tx in transactions if tx.type == "income"]),
            "expenseCount": len([tx for tx in transactions if tx.type == "expense"]),
            "totalTxCount": len(transactions)
        }
    }


@app.get("/api/reports/monthly", response_model=dict)
async def get_monthly_report(
    book_id: str = None,
    year: int = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Get monthly trend report for the last 12 months."""
    from datetime import datetime, timedelta
    
    if year is None:
        year = datetime.utcnow().year
    
    start_date = datetime(year - 1, datetime.utcnow().month, 1)
    
    query = db.query(Transaction).filter(
        (Transaction.user_id == current_user.id) &
        (Transaction.is_deleted == False) &
        (Transaction.date >= start_date)
    )
    
    if book_id:
        query = query.filter(Transaction.book_id == book_id)
    
    transactions = query.all()
    
    # Group by month
    monthly_data = {}
    for tx in transactions:
        month_key = tx.date.strftime("%Y-%m")
        if month_key not in monthly_data:
            monthly_data[month_key] = {"income": 0, "expense": 0, "count": 0}
        
        if tx.type == "income":
            monthly_data[month_key]["income"] += tx.amount
        else:
            monthly_data[month_key]["expense"] += tx.amount
        monthly_data[month_key]["count"] += 1
    
    # Format response
    months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    formatted = []
    
    for i in range(12):
        date = start_date + timedelta(days=30 * i)
        month_key = date.strftime("%Y-%m")
        data = monthly_data.get(month_key, {"income": 0, "expense": 0, "count": 0})
        
        formatted.append({
            "label": f"{months[date.month - 1]} {date.year}",
            "income": data["income"],
            "expense": data["expense"],
            "balance": data["income"] - data["expense"],
            "count": data["count"]
        })
    
    return {
        "success": True,
        "data": {"months": formatted}
    }


# ─── Notifications ──────────────────────────────────────────────────────────

@app.get("/api/auth/notifications", response_model=dict)
async def list_notifications(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List notifications for the current user."""
    notifications = db.query(Notification).filter(
        (Notification.user_id == current_user.id) | (Notification.user_id == None)
    ).order_by(Notification.created_at.desc()).all()
    
    return {
        "success": True,
        "data": [notif.to_dict() for notif in notifications]
    }


@app.patch("/api/auth/notifications/{notif_id}/read", response_model=dict)
async def mark_notification_read(
    notif_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Mark a notification as read."""
    from datetime import datetime
    
    notif = db.query(Notification).filter(Notification.id == notif_id).first()
    
    if not notif or (notif.user_id != current_user.id and notif.user_id is not None):
        raise HTTPException(status_code=404, detail="Notification not found")
    
    notif.is_read = True
    notif.read_at = datetime.utcnow()
    
    db.commit()
    db.refresh(notif)
    
    return {
        "success": True,
        "message": "Notification marked as read",
        "data": notif.to_dict()
    }


# ─── Admin Authentication ───────────────────────────────────────────────────

@app.post("/api/admin/auth/login", response_model=dict)
async def admin_login(credentials: AdminLogin, db: Session = Depends(get_db)):
    """Admin login."""
    admin = db.query(Admin).filter(Admin.username == credentials.username).first()
    
    if not admin or not verify_password(credentials.password, admin.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials"
        )
    
    if not admin.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin account is inactive"
        )
    
    # Create access token
    access_token = create_access_token(
        data={"sub": admin.id},
        expires_delta=timedelta(minutes=settings.access_token_expire_minutes)
    )
    
    # Log activity
    activity = ActivityLog(
        admin_id=admin.id,
        action="login",
        description=f"Admin {admin.username} logged in",
        category="admin"
    )
    db.add(activity)
    db.commit()
    
    return {
        "success": True,
        "message": "Admin login successful",
        "data": {
            "access_token": access_token,
            "token_type": "bearer",
            "admin": admin.to_dict()
        }
    }


@app.get("/api/admin/auth/me", response_model=dict)
async def get_current_admin_info(current_admin: Admin = Depends(get_current_admin)):
    """Get current admin information."""
    return {
        "success": True,
        "data": current_admin.to_dict()
    }


# ─── Admin User Management ──────────────────────────────────────────────────

@app.get("/api/admin/users", response_model=dict)
async def list_users(
    skip: int = 0,
    limit: int = 50,
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """List all users (admin only)."""
    users = db.query(User).offset(skip).limit(limit).all()
    total = db.query(User).count()
    
    return {
        "success": True,
        "data": [user.to_dict() for user in users],
        "total": total
    }


@app.patch("/api/admin/users/{user_id}/suspend", response_model=dict)
async def toggle_suspend_user(
    user_id: str,
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """Toggle user suspension status (admin only)."""
    from datetime import datetime
    
    user = db.query(User).filter(User.id == user_id).first()
    
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    user.is_suspended = not user.is_suspended
    user.suspended_at = datetime.utcnow() if user.is_suspended else None
    user.suspended_by = current_admin.id if user.is_suspended else None
    
    db.commit()
    db.refresh(user)
    
    # Log activity
    activity = ActivityLog(
        admin_id=current_admin.id,
        user_id=user.id,
        action="suspend" if user.is_suspended else "unsuspend",
        description=f"User {user.business_name} {'suspended' if user.is_suspended else 'unsuspended'}",
        category="admin"
    )
    db.add(activity)
    db.commit()
    
    return {
        "success": True,
        "message": f"User {'suspended' if user.is_suspended else 'unsuspended'}",
        "data": user.to_dict()
    }


@app.delete("/api/admin/users/{user_id}", response_model=dict)
async def delete_user(
    user_id: str,
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """Delete a user (admin only)."""
    user = db.query(User).filter(User.id == user_id).first()
    
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    # Log activity before deletion
    activity = ActivityLog(
        admin_id=current_admin.id,
        user_id=user.id,
        action="delete",
        description=f"User {user.business_name} deleted",
        category="admin"
    )
    db.add(activity)
    
    db.delete(user)
    db.commit()
    
    return {
        "success": True,
        "message": "User deleted"
    }


@app.delete("/api/admin/users/{user_id}/data", response_model=dict)
async def reset_user_data(
    user_id: str,
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """Reset all data for a user (admin only)."""
    user = db.query(User).filter(User.id == user_id).first()
    
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    # Delete all transactions and books
    db.query(Transaction).filter(Transaction.user_id == user_id).delete()
    db.query(RecordBook).filter(RecordBook.user_id == user_id).delete()
    db.query(Category).filter(Category.user_id == user_id).delete()
    
    # Log activity
    activity = ActivityLog(
        admin_id=current_admin.id,
        user_id=user.id,
        action="reset",
        description=f"User {user.business_name} data reset",
        category="admin"
    )
    db.add(activity)
    db.commit()
    
    return {
        "success": True,
        "message": "User data reset"
    }


# ─── Admin Notifications ────────────────────────────────────────────────────

@app.post("/api/admin/notifications/send", response_model=dict)
async def send_notification(
    notif_data: dict,
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """Send notification to users (admin only)."""
    user_ids = notif_data.get("user_ids", [])
    title = notif_data.get("title", "")
    message = notif_data.get("message", "")
    
    if not title or not message:
        raise HTTPException(status_code=400, detail="Title and message are required")
    
    # If no specific users, send to all
    if not user_ids:
        users = db.query(User).all()
        user_ids = [user.id for user in users]
    
    # Create notifications
    for user_id in user_ids:
        notif = Notification(
            user_id=user_id,
            title=title,
            message=message,
            type="info"
        )
        db.add(notif)
    
    # Log activity
    activity = ActivityLog(
        admin_id=current_admin.id,
        action="send_notif",
        description=f"Notification sent to {len(user_ids)} users",
        category="admin"
    )
    db.add(activity)
    db.commit()
    
    return {
        "success": True,
        "message": f"Notification sent to {len(user_ids)} users"
    }


@app.get("/api/admin/notifications", response_model=dict)
async def list_admin_notifications(
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """List all notifications (admin only)."""
    notifications = db.query(Notification).order_by(Notification.created_at.desc()).all()
    
    return {
        "success": True,
        "data": [notif.to_dict() for notif in notifications]
    }


# ─── Admin Activity Logs ────────────────────────────────────────────────────

@app.get("/api/admin/activity", response_model=dict)
async def list_activity_logs(
    skip: int = 0,
    limit: int = 100,
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """List activity logs (admin only)."""
    logs = db.query(ActivityLog).order_by(ActivityLog.created_at.desc()).offset(skip).limit(limit).all()
    total = db.query(ActivityLog).count()
    
    return {
        "success": True,
        "data": [log.to_dict() for log in logs],
        "total": total
    }


# ─── Admin Stats ────────────────────────────────────────────────────────────

@app.get("/api/admin/stats", response_model=dict)
async def get_admin_stats(
    current_admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """Get admin dashboard statistics."""
    total_users = db.query(User).count()
    active_users = db.query(User).filter(User.is_suspended == False).count()
    suspended_users = db.query(User).filter(User.is_suspended == True).count()
    total_transactions = db.query(Transaction).count()
    
    return {
        "success": True,
        "data": {
            "totalUsers": total_users,
            "activeUsers": active_users,
            "suspendedUsers": suspended_users,
            "totalTransactions": total_transactions
        }
    }


# ─── Error Handlers ─────────────────────────────────────────────────────────

@app.exception_handler(HTTPException)
async def http_exception_handler(request, exc):
    """Handle HTTP exceptions."""
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "message": exc.detail
        }
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=5000)
