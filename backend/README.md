# Chef Agent Backend

FastAPI backend for the Chef Agent app.

## Requirements

- Python 3.13+
- OpenAI API key
- Tavily API key
- `uv` recommended

## Environment Variables

Create `backend/.env`:

```env
OPENAI_API_KEY=your_openai_api_key
TAVILY_API_KEY=your_tavily_api_key
```

## Run Locally

Install dependencies:

```bash
uv sync
```

Start the API:

```bash
uv run uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

## Endpoints

- `GET /` health check
- `POST /recipe` recipe assistant endpoint with streaming response
