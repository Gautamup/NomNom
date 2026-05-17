from typing import Any

from dotenv import load_dotenv
from langchain.tools import tool
from tavily import TavilyClient

load_dotenv(".env")


def get_tavily_client() -> TavilyClient:
    return TavilyClient()

@tool
def web_search(query: str) -> dict[str, Any]:
    """Search the web for information"""
    return get_tavily_client().search(query)
