# Image Python officielle légère
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Seule dépendance système nécessaire : libzbar (bibliothèque native utilisée par pyzbar)
RUN apt-get update \
    && apt-get install -y --no-install-recommends libzbar0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY main.py .

# Exécution sans privilèges
RUN useradd --system --no-create-home --uid 10001 appuser
USER appuser

EXPOSE 5000

# Serveur WSGI de production (le serveur intégré de Flask est réservé au développement)
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "2", "--timeout", "60", "--access-logfile", "-", "main:app"]
