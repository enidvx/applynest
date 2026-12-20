
# ApplyNest

A lightweight job application tracker with guest mode and registered accounts.

## Features

- Guest mode with a maximum of 10 applications, stored in browser localStorage.
- Username/password registration and login.
- Password hashing using Werkzeug.
- SQLite persistence for registered users.
- User-specific job records.
- Kanban board with Wishlist, Applied, Interview, Offer and Rejected columns.
- Drag and drop applications between status columns.
- CV and cover-letter attachments stored locally in the browser.
- Edit and delete applications from their cards or the edit dialog.
- Dark mode by default with a remembered light-mode toggle.
- Search and status filtering.
- CSV import and export for all application fields. Imports are appended after validating the complete file.
- Frontend split into HTML, CSS and JavaScript.

## Requirements

- Debian 13 (or another Linux distribution)
- Python 3.11+
- Nginx
- HTTPS recommended for production

## Install

```bash
cd /opt/applynest

python3 -m venv .venv
. .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

Generate a secret key:

```bash
python3 -c 'import secrets; print(secrets.token_hex(32))'
```

Keep the generated key private. Configure it in the systemd service.

## Run manually for testing

```bash
export APPLYNEST_SECRET_KEY='REPLACE_WITH_GENERATED_SECRET'
export COOKIE_SECURE=false
.venv/bin/gunicorn --workers 2 --bind 127.0.0.1:8000 app:app
```

Open:

    http://YOUR_SERVER/jobboard/

Use COOKIE_SECURE=false only for temporary HTTP testing. Set it to true when HTTPS is configured.

## Nginx

Add these locations inside your existing server block. Do not replace the existing default site.

```nginx
location = /jobboard {
    return 301 /jobboard/;
}

location /jobboard/static/ {
    alias /opt/applynest/static/;
    expires 7d;
    add_header Cache-Control "public";
}

location /jobboard/ {
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    proxy_pass http://127.0.0.1:8000;
}
```

Validate and reload:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

## systemd service

Create `/etc/systemd/system/applynest.service`:

NOTE: replace User and Group with the ones you are starting the service.

```ini
[Unit]
Description=ApplyNest Job Tracker
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/opt/applynest
Environment=APPLYNEST_SECRET_KEY=REPLACE_WITH_GENERATED_SECRET
Environment=COOKIE_SECURE=true
ExecStart=/opt/applynest/.venv/bin/gunicorn --workers 2 --bind 127.0.0.1:8000 app:app
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Protect the application directory and database:

```bash
sudo chown -R www-data:www-data /opt/applynest
sudo chmod 750 /opt/applynest
sudo chmod 750 /opt/applynest/instance
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now applynest
sudo systemctl status applynest
```

Logs:

```bash
sudo journalctl -u applynest -f
```

## Database

SQLite database:

    /opt/applynest/instance/applynest.sqlite3

Back it up regularly. For example:

```bash
sudo systemctl stop applynest
sudo cp /opt/applynest/instance/applynest.sqlite3 \
  /opt/applynest/instance/applynest.sqlite3.backup
sudo systemctl start applynest
```

## Important notes

- Guest applications remain in that browser's localStorage.
- Guest applications are not automatically imported when registering.
- Registered applications are stored on the server and isolated by user ID.
- CV and cover-letter attachments are stored in the browser's IndexedDB. They are not uploaded to the server or synced between devices.
- CSV files include application fields and status, but not attachments. Board statuses are fixed by the app and have no separate settings to export.
- Use HTTPS in production because account sessions and credentials must be protected in transit.
- Set a strong, unique APPLYNEST_SECRET_KEY and keep it out of source control.
