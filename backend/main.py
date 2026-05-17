import json
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langchain_core.messages import HumanMessage
from langchain_core.messages.ai import AIMessageChunk


from agent import chef_agent, conversation_memory
from utils import encode_image

origins = ["http://localhost:3000"]
app = FastAPI(title="NomNom Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
def get_chef_agent():
    return chef_agent


def build_user_message(query: str | None, image_data_url: str | None) -> HumanMessage:
    content: list[dict[str, object]] = []

    if query:
        content.append({"type": "text", "text": query})

    if image_data_url:
        content.append({"type": "image_url", "image_url": {"url": image_data_url}})

    return HumanMessage(content=content)


def sse_event(event: str, data: dict[str, object]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str, ensure_ascii=False)}\n\n"


def chunk_to_text(chunk: AIMessageChunk) -> str:
    if isinstance(chunk.content, str):
        return chunk.content

    parts: list[str] = []
    for item in chunk.content:
        if isinstance(item, str):
            parts.append(item)
        elif isinstance(item, dict) and item.get("type") == "text":
            text = item.get("text")
            if isinstance(text, str):
                parts.append(text)

    return "".join(parts)


async def stream_recipe_events(
    agent,
    query: str | None,
    image_data_url: str | None,
    *,
    user_id: str,
    thread_id: str,
):
    yield sse_event("start", {"status": "started"})

    accumulated_text: list[str] = []
    normalized_query = query.strip() if query else ""
    thread_key = conversation_memory.compose_thread_key(user_id, thread_id)

    try:
        conversation_memory.checkpointer.delete_thread(thread_key)

        async for event in agent.astream_events(
            {
                "messages": [
                    *conversation_memory.build_messages(user_id, thread_id),
                    build_user_message(
                        query=normalized_query or None,
                        image_data_url=image_data_url,
                    ),
                ]
            },
            config={"configurable": {"thread_id": thread_key, "checkpoint_ns": "recipe"}},
            version="v2",
        ):
            event_name = event["event"]

            if event_name == "on_chat_model_stream":
                chunk = event["data"].get("chunk")
                if isinstance(chunk, AIMessageChunk):
                    text = chunk_to_text(chunk)
                    if text:
                        accumulated_text.append(text)
                        yield sse_event("token", {"text": text})

            elif event_name == "on_tool_start":
                yield sse_event(
                    "tool_start",
                    {
                        "name": event.get("name"),
                        "input": event["data"].get("input"),
                    },
                )

            elif event_name == "on_tool_end":
                yield sse_event(
                    "tool_end",
                    {
                        "name": event.get("name"),
                        "output": event["data"].get("output"),
                    },
                )

        final_text = "".join(accumulated_text)
        await conversation_memory.record_turn(
            user_id,
            thread_id,
            user_text=normalized_query,
            assistant_text=final_text,
            image_attached=image_data_url is not None,
        )
        yield sse_event("complete", {"text": final_text})
    except Exception as exc:
        yield sse_event("error", {"detail": str(exc)})


@app.get("/")
def health():
    return {"status": "healthy"}


@app.post("/recipe")
async def suggest_recipes(
    query: str | None = Form(default=None),
    img: UploadFile | None = File(default=None),
    user_id: str | None = Header(default=None, alias="x-user-id"),
    thread_id: str | None = Header(default=None, alias="x-thread-id"),
    agent=Depends(get_chef_agent),
):
    if not query and img is None:
        raise HTTPException(status_code=400, detail="Provide `query`, `img`, or both.")

    image_data_url: str | None = None
    if img is not None:
        image_bytes = await img.read()
        image_data_url = encode_image(image_bytes, img.content_type)

    resolved_user_id = user_id or f"user-{uuid4()}"
    resolved_thread_id = thread_id or f"thread-{uuid4()}"

    return StreamingResponse(
        stream_recipe_events(
            agent,
            query,
            image_data_url,
            user_id=resolved_user_id,
            thread_id=resolved_thread_id,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
