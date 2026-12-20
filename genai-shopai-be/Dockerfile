FROM python:3.13-slim@sha256:608ead88b4be5e5f73e861b3fc7cc07076c9565a907051140a252e4d7be36534

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app
# schema.sql chạy khi khởi động nếu DB_AUTO_MIGRATE=true (docker compose bật sẵn).
COPY supabase/schema.sql ./supabase/schema.sql

RUN useradd --system --uid 10001 --home-dir /app shopai
USER shopai

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status == 200 else 1)"

# Chạy sau reverse proxy: đặt FORWARDED_ALLOW_IPS=<IP proxy> để giới hạn tốc độ theo IP thật của khách.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
