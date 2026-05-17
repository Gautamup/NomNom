from dotenv import load_dotenv
from langchain.agents import create_agent

load_dotenv(".env")

from chat_memory import ConversationMemoryManager
from prompt import system_prompt
from tools import web_search
from langgraph.checkpoint.memory import InMemorySaver

checkpointer = InMemorySaver()

chef_agent = create_agent(
    model="gpt-5-nano",
    tools=[web_search],
    system_prompt=system_prompt,
    checkpointer=checkpointer
)

conversation_memory = ConversationMemoryManager(checkpointer)
