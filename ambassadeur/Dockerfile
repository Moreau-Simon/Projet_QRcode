# Image Python officielle légère
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY main.py .

# Exécution sans privilèges
RUN useradd --system --no-create-home --uid 10001 appuser
USER appuser

# Port interne (Nginx fait proxy_pass vers ambassadeur:8000)
EXPOSE 8000

# Serveur WSGI de production ; timeout supérieur à HTTP_TIMEOUT des appels internes
CMD ["gunicorn", "--bind", "0.0.0.0:8000", "--workers", "2", "--threads", "4", "--timeout", "90", "--access-logfile", "-", "main:app"]
