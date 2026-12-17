"""
SQLAlchemy ORM models for SMERecord application.
Defines the database schema for users, transactions, books, and admin data.
"""

from sqlalchemy import Column, Integer, String, Float, DateTime, Boolean, Text, ForeignKey, Enum as SQLEnum
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import relationship
from datetime import datetime
import enum
import uuid

Base = declarative_base()


class User(Base):
    """User model for storing user account information."""
    __tablename__ = "users"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    full_name = Column(String(100), nullable=False)
    business_name = Column(String(100), unique=True, nullable=False)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    
    # Email verification
    is_verified = Column(Boolean, default=False)
    verification_token = Column(String(255), nullable=True)
    verification_token_expiry = Column(DateTime, nullable=True)
    
    # Password reset
    reset_password_token = Column(String(255), nullable=True)
    reset_password_expiry = Column(DateTime, nullable=True)
    
    # Admin moderation
    is_suspended = Column(Boolean, default=False, index=True)
    suspended_at = Column(DateTime, nullable=True)
    suspended_by = Column(String, ForeignKey("admins.id"), nullable=True)
    suspend_reason = Column(String(500), default="")
    
    # User preferences
    currency = Column(String(10), default="NGN")
    timezone = Column(String(50), default="Africa/Lagos")
    
    # Timestamps
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    # Relationships
    record_books = relationship("RecordBook", back_populates="user", cascade="all, delete-orphan")
    transactions = relationship("Transaction", back_populates="user", cascade="all, delete-orphan")
    categories = relationship("Category", back_populates="user", cascade="all, delete-orphan")
    notifications = relationship("Notification", back_populates="user", cascade="all, delete-orphan")
    
    def to_dict(self):
        """Convert user to dictionary (public view)."""
        return {
            "id": self.id,
            "fullName": self.full_name,
            "businessName": self.business_name,
            "email": self.email,
            "isVerified": self.is_verified,
            "isSuspended": self.is_suspended,
            "currency": self.currency,
            "timezone": self.timezone,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class Admin(Base):
    """Admin model for storing administrator account information."""
    __tablename__ = "admins"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    username = Column(String(100), unique=True, nullable=False)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(50), default="admin")
    
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    def to_dict(self):
        """Convert admin to dictionary."""
        return {
            "id": self.id,
            "username": self.username,
            "email": self.email,
            "role": self.role,
            "isActive": self.is_active,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class RecordBook(Base):
    """Record book model for organizing transactions."""
    __tablename__ = "record_books"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    description = Column(String(500), default="")
    
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    # Relationships
    user = relationship("User", back_populates="record_books")
    transactions = relationship("Transaction", back_populates="record_book", cascade="all, delete-orphan")
    
    def to_dict(self):
        """Convert record book to dictionary."""
        return {
            "id": self.id,
            "userId": self.user_id,
            "name": self.name,
            "description": self.description,
            "isActive": self.is_active,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class Transaction(Base):
    """Transaction model for storing income and expense entries."""
    __tablename__ = "transactions"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    book_id = Column(String, ForeignKey("record_books.id"), nullable=False, index=True)
    
    type = Column(String(20), nullable=False)  # "income" or "expense"
    amount = Column(Float, nullable=False)
    payment_method = Column(String(50), default="cash")  # cash, bank, pos, mobile, cheque, other
    category = Column(String(100), default="Uncategorized")
    sub_category = Column(String(100), default="")
    description = Column(String(500), default="")
    
    date = Column(DateTime, nullable=False, index=True)
    reference_number = Column(String(100), default="")
    tags = Column(String(500), default="")  # JSON string of tags
    
    is_deleted = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    # Relationships
    user = relationship("User", back_populates="transactions")
    record_book = relationship("RecordBook", back_populates="transactions")
    
    def to_dict(self):
        """Convert transaction to dictionary."""
        return {
            "id": self.id,
            "userId": self.user_id,
            "bookId": self.book_id,
            "type": self.type,
            "amount": self.amount,
            "paymentMethod": self.payment_method,
            "category": self.category,
            "subCategory": self.sub_category,
            "description": self.description,
            "date": self.date.isoformat() if self.date else None,
            "referenceNumber": self.reference_number,
            "tags": self.tags.split(",") if self.tags else [],
            "isDeleted": self.is_deleted,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class Category(Base):
    """Category model for user-defined transaction categories."""
    __tablename__ = "categories"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    
    name = Column(String(100), nullable=False)
    type = Column(String(20), default="expense")  # "income" or "expense"
    color = Column(String(20), default="#000000")
    
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    # Relationships
    user = relationship("User", back_populates="categories")
    
    def to_dict(self):
        """Convert category to dictionary."""
        return {
            "id": self.id,
            "userId": self.user_id,
            "name": self.name,
            "type": self.type,
            "color": self.color,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class Notification(Base):
    """Notification model for system and user notifications."""
    __tablename__ = "notifications"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String, ForeignKey("users.id"), nullable=True, index=True)  # NULL for broadcast
    
    title = Column(String(200), nullable=False)
    message = Column(Text, nullable=False)
    type = Column(String(50), default="info")  # info, warning, error, success
    
    is_read = Column(Boolean, default=False)
    read_at = Column(DateTime, nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    # Relationships
    user = relationship("User", back_populates="notifications")
    
    def to_dict(self):
        """Convert notification to dictionary."""
        return {
            "id": self.id,
            "userId": self.user_id,
            "title": self.title,
            "message": self.message,
            "type": self.type,
            "isRead": self.is_read,
            "readAt": self.read_at.isoformat() if self.read_at else None,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class ActivityLog(Base):
    """Activity log model for tracking admin and system activities."""
    __tablename__ = "activity_logs"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    admin_id = Column(String, ForeignKey("admins.id"), nullable=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=True)
    
    action = Column(String(100), nullable=False)
    description = Column(Text, nullable=False)
    category = Column(String(50), default="system")
    
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    
    def to_dict(self):
        """Convert activity log to dictionary."""
        return {
            "id": self.id,
            "adminId": self.admin_id,
            "userId": self.user_id,
            "action": self.action,
            "description": self.description,
            "category": self.category,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class PlatformSettings(Base):
    """Platform settings model for global application configuration."""
    __tablename__ = "platform_settings"
    
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    
    key = Column(String(100), unique=True, nullable=False)
    value = Column(Text, nullable=False)
    description = Column(String(500), default="")
    
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    def to_dict(self):
        """Convert settings to dictionary."""
        return {
            "id": self.id,
            "key": self.key,
            "value": self.value,
            "description": self.description,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
        }
