# SMERecord v2.0 - Deployment Guide

This guide provides comprehensive instructions for deploying SMERecord v2.0 in various environments.

## Table of Contents

1. [Local Development](#local-development)
2. [Docker Deployment](#docker-deployment)
3. [Production Deployment](#production-deployment)
4. [Environment Configuration](#environment-configuration)
5. [Troubleshooting](#troubleshooting)

## Local Development

### Prerequisites

- Python 3.8 or higher
- pip (Python package manager)
- SQLite (included with Python) or PostgreSQL

### Step-by-Step Setup

1. **Extract the project:**
   ```bash
   unzip smerecord_rebuilt.zip
   cd smerecord_rebuilt
   ```

2. **Set up the backend:**
   ```bash
   cd backend
   python3 -m venv venv
   source venv/bin/activate  # On Windows: venv\Scripts\activate
   pip install -r requirements.txt
   ```

3. **Configure environment:**
   ```bash
   cp .env.example .env
   # Edit .env with your settings (default SQLite is fine for development)
   ```

4. **Initialize the database:**
   ```bash
   python3 -c "from database import init_db; init_db()"
   ```

5. **Create a test admin user (optional):**
   ```bash
   python3 << 'EOF'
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
   print("Admin user created: username=admin, password=admin123")
   EOF
   ```

6. **Start the backend:**
   ```bash
   python3 main.py
   ```

   The backend will be available at `http://localhost:5000`

7. **In a new terminal, serve the frontend:**
   ```bash
   cd frontend
   python3 -m http.server 5000
   ```

   The frontend will be available at `http://localhost:5000`

### Access the Application

- **User Dashboard:** `http://localhost:5000`
- **Admin Dashboard:** `http://localhost:5000/admin-login.html`
- **API Documentation:** `http://localhost:5000/docs`

## Docker Deployment

### Prerequisites

- Docker
- Docker Compose

### Quick Start

1. **Extract the project:**
   ```bash
   unzip smerecord_rebuilt.zip
   cd smerecord_rebuilt
   ```

2. **Configure environment:**
   ```bash
   cd backend
   cp .env.example .env
   # Edit .env with production settings
   cd ..
   ```

3. **Start the application:**
   ```bash
   docker-compose up -d
   ```

4. **Initialize the database:**
   ```bash
   docker-compose exec backend python3 -c "from database import init_db; init_db()"
   ```

5. **Create an admin user:**
   ```bash
   docker-compose exec backend python3 << 'EOF'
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
   print("Admin user created")
   EOF
   ```

### Access the Application

- **Application:** `http://localhost`
- **API Documentation:** `http://localhost/docs`

### Useful Docker Commands

```bash
# View logs
docker-compose logs -f backend

# Stop the application
docker-compose down

# Rebuild images
docker-compose build --no-cache

# Access the database
docker-compose exec db psql -U smerecord -d smerecord
```

## Production Deployment

### Prerequisites

- Ubuntu/Debian server or similar
- Python 3.8+
- PostgreSQL
- Nginx
- Supervisor or systemd

### Step-by-Step Production Setup

1. **Install system dependencies:**
   ```bash
   sudo apt-get update
   sudo apt-get install -y python3 python3-pip python3-venv postgresql nginx supervisor
   ```

2. **Create application user:**
   ```bash
   sudo useradd -m -s /bin/bash smerecord
   sudo su - smerecord
   ```

3. **Clone/extract the application:**
   ```bash
   cd /home/smerecord
   unzip smerecord_rebuilt.zip
   cd smerecord_rebuilt
   ```

4. **Set up the backend:**
   ```bash
   cd backend
   python3 -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   pip install gunicorn
   ```

5. **Configure PostgreSQL:**
   ```bash
   sudo -u postgres psql << 'EOF'
   CREATE DATABASE smerecord;
   CREATE USER smerecord_user WITH PASSWORD 'strong_password_here';
   ALTER ROLE smerecord_user SET client_encoding TO 'utf8';
   ALTER ROLE smerecord_user SET default_transaction_isolation TO 'read committed';
   ALTER ROLE smerecord_user SET default_transaction_deferrable TO on;
   ALTER ROLE smerecord_user SET default_transaction_read_committed TO on;
   GRANT ALL PRIVILEGES ON DATABASE smerecord TO smerecord_user;
   EOF
   ```

6. **Configure environment:**
   ```bash
   cp .env.example .env
   # Edit .env with production settings:
   # DATABASE_URL=postgresql://smerecord_user:strong_password_here@localhost:5432/smerecord
   # SECRET_KEY=your-very-long-random-secret-key
   # DEBUG=False
   # ENVIRONMENT=production
   ```

7. **Initialize the database:**
   ```bash
   python3 -c "from database import init_db; init_db()"
   ```

8. **Create admin user:**
   ```bash
   python3 << 'EOF'
   from database import SessionLocal
   from models import Admin
   from auth import hash_password

   db = SessionLocal()
   admin = Admin(
       username="admin",
       email="admin@example.com",
       password_hash=hash_password("your_secure_password"),
       role="admin"
   )
   db.add(admin)
   db.commit()
   EOF
   ```

9. **Set up Supervisor for the backend:**
   ```bash
   sudo tee /etc/supervisor/conf.d/smerecord.conf > /dev/null << 'EOF'
   [program:smerecord]
   directory=/home/smerecord/smerecord_rebuilt/backend
   command=/home/smerecord/smerecord_rebuilt/backend/venv/bin/gunicorn -w 4 -k uvicorn.workers.UvicornWorker main:app --bind 127.0.0.1:8000
   user=smerecord
   autostart=true
   autorestart=true
   stderr_logfile=/var/log/smerecord.err.log
   stdout_logfile=/var/log/smerecord.out.log
   EOF

   sudo supervisorctl reread
   sudo supervisorctl update
   sudo supervisorctl start smerecord
   ```

10. **Configure Nginx:**
    ```bash
    sudo tee /etc/nginx/sites-available/smerecord > /dev/null << 'EOF'
    upstream smerecord_backend {
        server 127.0.0.1:8000;
    }

    server {
        listen 80;
        server_name your_domain.com;

        # Redirect HTTP to HTTPS
        return 301 https://$server_name$request_uri;
    }

    server {
        listen 443 ssl http2;
        server_name your_domain.com;

        # SSL certificates (use Let's Encrypt)
        ssl_certificate /etc/letsencrypt/live/your_domain.com/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/your_domain.com/privkey.pem;

        # Security headers
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "SAMEORIGIN" always;

        # Serve static files
        location / {
            root /home/smerecord/smerecord_rebuilt/frontend;
            try_files $uri $uri/ /index.html;
        }

        # Proxy API requests
        location /api {
            proxy_pass http://smerecord_backend;
            proxy_http_version 1.1;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection 'upgrade';
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
            proxy_cache_bypass $http_upgrade;
        }

        # Proxy docs
        location /docs {
            proxy_pass http://smerecord_backend;
            proxy_http_version 1.1;
            proxy_set_header Host $host;
        }

        location /redoc {
            proxy_pass http://smerecord_backend;
            proxy_http_version 1.1;
            proxy_set_header Host $host;
        }
    }
    EOF

    sudo ln -s /etc/nginx/sites-available/smerecord /etc/nginx/sites-enabled/
    sudo nginx -t
    sudo systemctl restart nginx
    ```

11. **Set up SSL with Let's Encrypt:**
    ```bash
    sudo apt-get install -y certbot python3-certbot-nginx
    sudo certbot certonly --nginx -d your_domain.com
    ```

12. **Monitor the application:**
    ```bash
    # View logs
    tail -f /var/log/smerecord.out.log
    tail -f /var/log/smerecord.err.log

    # Check status
    sudo supervisorctl status smerecord
    ```

## Environment Configuration

### Backend Environment Variables

Create a `.env` file in the `backend` directory:

```env
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/smerecord

# JWT
SECRET_KEY=your-super-secret-key-change-this-in-production
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=30
REFRESH_TOKEN_EXPIRE_DAYS=7

# Email (optional)
SMTP_SERVER=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASSWORD=your-app-password
FROM_EMAIL=noreply@onexportalhq.com

# Cloudflare Turnstile
TURNSTILE_SECRET_KEY=your-turnstile-secret-key

# Application
ENVIRONMENT=production
DEBUG=False
ALLOWED_ORIGINS=https://your_domain.com,https://www.your_domain.com
```

## Troubleshooting

### Backend won't start

**Error:** `Address already in use`
- Solution: Change the port in `main.py` or kill the process using port 5000

**Error:** `ModuleNotFoundError: No module named 'fastapi'`
- Solution: Ensure virtual environment is activated and dependencies are installed

### Database connection errors

**Error:** `could not connect to server`
- Solution: Verify PostgreSQL is running and credentials are correct

**Error:** `FATAL: Ident authentication failed`
- Solution: Update PostgreSQL `pg_hba.conf` to use `md5` or `password` authentication

### Frontend can't connect to backend

**Error:** `Cannot connect to server`
- Solution: Verify backend is running and CORS is configured correctly

**Error:** `401 Unauthorized`
- Solution: Check that JWT token is being sent in Authorization header

### Docker issues

**Error:** `Cannot connect to Docker daemon`
- Solution: Ensure Docker is running: `sudo systemctl start docker`

**Error:** `Port already in use`
- Solution: Change port in `docker-compose.yml` or stop conflicting containers

## Performance Optimization

1. **Enable caching:**
   - Use Redis for session caching
   - Implement HTTP caching headers

2. **Database optimization:**
   - Add indexes on frequently queried columns
   - Use connection pooling

3. **Frontend optimization:**
   - Minify CSS and JavaScript
   - Enable gzip compression in Nginx
   - Use CDN for static assets

## Backup and Recovery

### Database backup

```bash
# PostgreSQL backup
pg_dump -U smerecord smerecord > backup.sql

# Restore
psql -U smerecord smerecord < backup.sql
```

### Application backup

```bash
# Backup entire application
tar -czf smerecord_backup.tar.gz /home/smerecord/smerecord_rebuilt/
```

## Security Checklist

- [ ] Change default admin password
- [ ] Update SECRET_KEY with a strong random value
- [ ] Enable HTTPS/SSL
- [ ] Configure firewall rules
- [ ] Set up regular backups
- [ ] Enable audit logging
- [ ] Configure CORS for your domain only
- [ ] Use strong database passwords
- [ ] Keep dependencies updated
- [ ] Monitor application logs regularly

## Support

For issues or questions, please refer to the main README.md or contact the development team.
