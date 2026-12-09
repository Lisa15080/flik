ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE}
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOST=0.0.0.0 DATA_DIR=/app/data
COPY requirements.txt .
RUN pip install --retries 8 --timeout 90 --no-cache-dir -r requirements.txt && useradd --system --uid 10001 rich && mkdir /app/data && chown rich /app/data && chmod 700 /app/data
COPY *.py ./
COPY migrations migrations
COPY static static
RUN chmod -R a+rX static migrations && python schema.py
USER rich
EXPOSE 8787
HEALTHCHECK --interval=20s --timeout=5s --start-period=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8787/')"
CMD ["python","app.py"]
