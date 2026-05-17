import base64


def encode_image(img_bytes: bytes, content_type: str | None = None) -> str:
    mime_type = content_type or "image/jpeg"
    img_b64 = base64.b64encode(img_bytes).decode("utf-8")
    return f"data:{mime_type};base64,{img_b64}"
