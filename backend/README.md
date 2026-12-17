# SMERecord Backend (FastAPI)

A modern, robust backend for the SMERecord business ledger application, built with FastAPI and SQLAlchemy.

## Features

- **User Management:** Registration, login, authentication with JWT tokens
- **Financial Records:** Create and manage record books, transactions, and categories
- **Reporting:** Generate financial summaries, monthly trends, and category breakdowns
- **Admin Panel:** User management, notifications, activity logs, and platform settings
- **Database-Backed State:** All persistent data stored in the database (no localStorage dependency)
- **Security:** Password hashing, JWT authentication, CORS protection

## Technology Stack

- **Framework:** FastAPI
- **Database:** SQLAlchemy ORM with SQLite (development) or PostgreSQL (production)
- **Authentication:** JWT with bcrypt password hashing
- **Server:** Uvicorn

## Installation

1. **Create a virtual environment:**
   ```bash
   python3 -m venv venv
   source venv/bin/activate  # On Windows: venv\Scripts\activate
   ```

2. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

3. **Configure environment:**
   ```bash
   cp .env.example .env
   # Edit .env with your configuration
   ```

4. **Initialize the database:**
   ```bash
   python3 -c "from database import init_db; init_db()"
   ```

## Running the Application

```bash
python3 main.py
```

The API will be available at `http://localhost:5000`

### API Documentation

- **Swagger UI:** `http://localhost:5000/docs`
- **ReDoc:** `http://localhost:5000/redoc`

## Project Structure

```
backend/
├── main.py              # FastAPI application and route handlers
├── models.py            # SQLAlchemy ORM models
├── schemas.py           # Pydantic request/response schemas
├── database.py          # Database connection and session management
├── auth.py              # Authentication utilities
├── config.py            # Configuration and environment variables
├── requirements.txt     # Python dependencies
└── README.md           # This file
```

## API Endpoints

### Authentication
- `POST /api/auth/register` - Register a new user
- `POST /api/auth/login` - User login
- `GET /api/auth/me` - Get current user info
- `PUT /api/auth/me` - Update user preferences

### Record Books
- `GET /api/books` - List user's record books
- `POST /api/books` - Create a new record book
- `PUT /api/books/{book_id}` - Update a record book
- `DELETE /api/books/{book_id}` - Delete a record book

### Transactions
- `GET /api/transactions` - List transactions
- `POST /api/transactions` - Create a transaction
- `PUT /api/transactions/{tx_id}` - Update a transaction
- `DELETE /api/transactions/{tx_id}` - Delete a transaction

### Categories
- `GET /api/categories` - List categories
- `POST /api/categories` - Create a category
- `PUT /api/categories/{cat_id}` - Update a category
- `DELETE /api/categories/{cat_id}` - Delete a category

### Reports
- `GET /api/reports/summary` - Get financial summary
- `GET /api/reports/monthly` - Get monthly trends

### Notifications
- `GET /api/auth/notifications` - List user notifications
- `PATCH /api/auth/notifications/{notif_id}/read` - Mark notification as read

### Admin
- `POST /api/admin/auth/login` - Admin login
- `GET /api/admin/auth/me` - Get current admin info
- `GET /api/admin/users` - List all users
- `PATCH /api/admin/users/{user_id}/suspend` - Toggle user suspension
- `DELETE /api/admin/users/{user_id}` - Delete a user
- `DELETE /api/admin/users/{user_id}/data` - Reset user data
- `POST /api/admin/notifications/send` - Send notification to users
- `GET /api/admin/notifications` - List all notifications
- `GET /api/admin/activity` - List activity logs
- `GET /api/admin/stats` - Get admin dashboard statistics

## Database Schema

### Users
- id, full_name, business_name, email, password_hash
- is_verified, verification_token, verification_token_expiry
- reset_password_token, reset_password_expiry
- is_suspended, suspended_at, suspended_by, suspend_reason
- currency, timezone, created_at, updated_at

### Admins
- id, username, email, password_hash, role
- is_active, created_at, updated_at

### Record Books
- id, user_id, name, description
- is_active, created_at, updated_at

### Transactions
- id, user_id, book_id, type, amount
- payment_method, category, sub_category, description
- date, reference_number, tags
- is_deleted, created_at, updated_at

### Categories
- id, user_id, name, type, color
- created_at, updated_at

### Notifications
- id, user_id, title, message, type
- is_read, read_at, created_at, updated_at

### Activity Logs
- id, admin_id, user_id, action, description, category
- created_at

### Platform Settings
- id, key, value, description, updated_at

## Development

### Create a test admin user

```python
from database import SessionLocal
from models import Admin
from auth import hash_password

db = SessionLocal()
admin = Admin(
    username="admin",
    email="admin@example.com",
    password_hash=hash_password("admin123"),
    role="admin"
)
db.add(admin)
db.commit()
```

## Notes

- All persistent user data is stored in the database
- JWT tokens are used for stateless authentication
- Client-side caching is only used for non-sensitive, temporary data
- The API follows RESTful conventions
- All responses include a `success` field for easy error handling

## License

Proprietary - SMERecord
