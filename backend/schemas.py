"""
Pydantic schemas for request/response validation in SMERecord API.
"""

from pydantic import BaseModel, EmailStr, Field
from typing import Optional, List
from datetime import datetime


# ─── User Schemas ───────────────────────────────────────────────────────────

class UserRegister(BaseModel):
    """Schema for user registration."""
    full_name: str = Field(..., min_length=1, max_length=100)
    business_name: str = Field(..., min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(..., min_length=6)


class UserLogin(BaseModel):
    """Schema for user login."""
    business_name: str
    password: str


class UserResponse(BaseModel):
    """Schema for user response."""
    id: str
    fullName: str
    businessName: str
    email: str
    isVerified: bool
    isSuspended: bool
    currency: str
    timezone: str
    createdAt: Optional[str]


class UserUpdate(BaseModel):
    """Schema for updating user preferences."""
    currency: Optional[str] = None
    timezone: Optional[str] = None


# ─── Admin Schemas ──────────────────────────────────────────────────────────

class AdminLogin(BaseModel):
    """Schema for admin login."""
    username: str
    password: str


class AdminResponse(BaseModel):
    """Schema for admin response."""
    id: str
    username: str
    email: str
    role: str
    isActive: bool
    createdAt: Optional[str]


# ─── Record Book Schemas ────────────────────────────────────────────────────

class RecordBookCreate(BaseModel):
    """Schema for creating a record book."""
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = None


class RecordBookUpdate(BaseModel):
    """Schema for updating a record book."""
    name: Optional[str] = None
    description: Optional[str] = None


class RecordBookResponse(BaseModel):
    """Schema for record book response."""
    id: str
    userId: str
    name: str
    description: str
    isActive: bool
    createdAt: Optional[str]


# ─── Transaction Schemas ────────────────────────────────────────────────────

class TransactionCreate(BaseModel):
    """Schema for creating a transaction."""
    book_id: str
    type: str = Field(..., pattern="^(income|expense)$")
    amount: float = Field(..., gt=0)
    payment_method: Optional[str] = "cash"
    category: Optional[str] = "Uncategorized"
    sub_category: Optional[str] = None
    description: Optional[str] = None
    date: datetime
    reference_number: Optional[str] = None
    tags: Optional[List[str]] = None


class TransactionUpdate(BaseModel):
    """Schema for updating a transaction."""
    type: Optional[str] = None
    amount: Optional[float] = None
    payment_method: Optional[str] = None
    category: Optional[str] = None
    sub_category: Optional[str] = None
    description: Optional[str] = None
    date: Optional[datetime] = None
    reference_number: Optional[str] = None
    tags: Optional[List[str]] = None


class TransactionResponse(BaseModel):
    """Schema for transaction response."""
    id: str
    userId: str
    bookId: str
    type: str
    amount: float
    paymentMethod: str
    category: str
    subCategory: str
    description: str
    date: Optional[str]
    referenceNumber: str
    tags: List[str]
    isDeleted: bool
    createdAt: Optional[str]


# ─── Category Schemas ───────────────────────────────────────────────────────

class CategoryCreate(BaseModel):
    """Schema for creating a category."""
    name: str = Field(..., min_length=1, max_length=100)
    type: str = Field(..., pattern="^(income|expense)$")
    color: Optional[str] = "#000000"


class CategoryUpdate(BaseModel):
    """Schema for updating a category."""
    name: Optional[str] = None
    type: Optional[str] = None
    color: Optional[str] = None


class CategoryResponse(BaseModel):
    """Schema for category response."""
    id: str
    userId: str
    name: str
    type: str
    color: str
    createdAt: Optional[str]


# ─── Notification Schemas ───────────────────────────────────────────────────

class NotificationCreate(BaseModel):
    """Schema for creating a notification."""
    user_id: Optional[str] = None
    title: str = Field(..., min_length=1, max_length=200)
    message: str = Field(..., min_length=1)
    type: Optional[str] = "info"


class NotificationResponse(BaseModel):
    """Schema for notification response."""
    id: str
    userId: Optional[str]
    title: str
    message: str
    type: str
    isRead: bool
    readAt: Optional[str]
    createdAt: Optional[str]


# ─── Report Schemas ─────────────────────────────────────────────────────────

class ReportSummary(BaseModel):
    """Schema for report summary response."""
    totalIncome: float
    totalExpense: float
    netBalance: float
    cashIncome: float
    bankIncome: float
    cashExpense: float
    bankExpense: float
    cashOnHand: float
    incomeCount: int
    expenseCount: int
    totalTxCount: int


class MonthlyTrend(BaseModel):
    """Schema for monthly trend data."""
    label: str
    income: float
    expense: float
    balance: float
    count: int


class CategoryBreakdown(BaseModel):
    """Schema for category breakdown data."""
    name: str
    total: float
    count: int
    percentage: int


# ─── Activity Log Schemas ───────────────────────────────────────────────────

class ActivityLogResponse(BaseModel):
    """Schema for activity log response."""
    id: str
    adminId: Optional[str]
    userId: Optional[str]
    action: str
    description: str
    category: str
    createdAt: Optional[str]


# ─── Token Schemas ──────────────────────────────────────────────────────────

class Token(BaseModel):
    """Schema for token response."""
    access_token: str
    token_type: str = "bearer"
    user: Optional[UserResponse] = None


class AdminToken(BaseModel):
    """Schema for admin token response."""
    access_token: str
    token_type: str = "bearer"
    admin: Optional[AdminResponse] = None


# ─── Error Response ─────────────────────────────────────────────────────────

class ErrorResponse(BaseModel):
    """Schema for error responses."""
    success: bool = False
    message: str
    details: Optional[dict] = None


class SuccessResponse(BaseModel):
    """Schema for success responses."""
    success: bool = True
    message: Optional[str] = None
    data: Optional[dict] = None
