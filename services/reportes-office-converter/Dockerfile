FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    libreoffice-calc \
    libreoffice-writer \
    fonts-crosextra-caladea \
    fonts-crosextra-carlito \
    fonts-dejavu \
    fonts-liberation \
    fontconfig \
  && rm -rf /var/lib/apt/lists/*

COPY fonts/MTCORSVA.TTF /usr/local/share/fonts/reportes/MTCORSVA.TTF
RUN fc-cache -f \
  && python -c "import subprocess; family = subprocess.check_output(['fc-match', '-f', '%{family}', 'Monotype Corsiva'], text=True).strip(); assert family == 'Monotype Corsiva', family"

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

CMD exec gunicorn --bind :${PORT:-8080} --workers 1 --threads 2 --timeout 300 app:app
