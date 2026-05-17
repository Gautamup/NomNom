from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass, field

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from langgraph.checkpoint.memory import InMemorySaver


@dataclass
class ConversationTurn:
    user_text: str
    assistant_text: str


@dataclass
class ThreadMemory:
    summary: str = ""
    turns: list[ConversationTurn] = field(default_factory=list)


@dataclass
class UserMemory:
    threads: OrderedDict[str, ThreadMemory] = field(default_factory=OrderedDict)


class ConversationMemoryManager:
    def __init__(
        self,
        checkpointer: InMemorySaver,
        *,
        max_users: int = 10,
        max_turns: int = 10,
        summary_model: str = "gpt-5-nano",
    ) -> None:
        self.checkpointer = checkpointer
        self.max_users = max_users
        self.max_turns = max_turns
        self.users: OrderedDict[str, UserMemory] = OrderedDict()
        self.summarizer = ChatOpenAI(model=summary_model)

    def compose_thread_key(self, user_id: str, thread_id: str) -> str:
        return f"{user_id}:{thread_id}"

    def _touch_user(self, user_id: str) -> UserMemory:
        user_memory = self.users.get(user_id)
        if user_memory is None:
            user_memory = UserMemory()
            self.users[user_id] = user_memory
        else:
            self.users.move_to_end(user_id)

        self._evict_old_users()
        return user_memory

    def _touch_thread(self, user_memory: UserMemory, thread_id: str) -> ThreadMemory:
        thread_memory = user_memory.threads.get(thread_id)
        if thread_memory is None:
            thread_memory = ThreadMemory()
            user_memory.threads[thread_id] = thread_memory
        else:
            user_memory.threads.move_to_end(thread_id)

        return thread_memory

    def _evict_old_users(self) -> None:
        while len(self.users) > self.max_users:
            evicted_user_id, evicted_user_memory = self.users.popitem(last=False)
            for thread_id in evicted_user_memory.threads:
                self.checkpointer.delete_thread(
                    self.compose_thread_key(evicted_user_id, thread_id)
                )

    def get_or_create_thread(self, user_id: str, thread_id: str) -> ThreadMemory:
        user_memory = self._touch_user(user_id)
        return self._touch_thread(user_memory, thread_id)

    def build_messages(
        self,
        user_id: str,
        thread_id: str,
    ) -> list[SystemMessage | HumanMessage | AIMessage]:
        thread_memory = self.get_or_create_thread(user_id, thread_id)
        messages: list[SystemMessage | HumanMessage | AIMessage] = []

        if thread_memory.summary:
            messages.append(
                SystemMessage(
                    content=(
                        "Conversation summary for prior context. "
                        "Use it as background memory and prefer newer user messages when conflicts exist.\n\n"
                        f"{thread_memory.summary}"
                    )
                )
            )

        for turn in thread_memory.turns:
            messages.append(HumanMessage(content=turn.user_text))
            messages.append(AIMessage(content=turn.assistant_text))

        return messages

    async def record_turn(
        self,
        user_id: str,
        thread_id: str,
        *,
        user_text: str,
        assistant_text: str,
        image_attached: bool,
    ) -> None:
        thread_memory = self.get_or_create_thread(user_id, thread_id)
        normalized_user_text = user_text.strip()

        if image_attached:
            image_note = "User attached an image with this request."
            normalized_user_text = (
                f"{normalized_user_text}\n\n[{image_note}]"
                if normalized_user_text
                else image_note
            )

        thread_memory.turns.append(
            ConversationTurn(
                user_text=normalized_user_text,
                assistant_text=assistant_text.strip(),
            )
        )

        if len(thread_memory.turns) > self.max_turns:
            await self._summarize_and_trim(thread_memory)
            self.checkpointer.delete_thread(self.compose_thread_key(user_id, thread_id))

    async def _summarize_and_trim(self, thread_memory: ThreadMemory) -> None:
        turns_to_summarize = thread_memory.turns[:-self.max_turns]
        thread_memory.turns = thread_memory.turns[-self.max_turns :]

        transcript_parts: list[str] = []
        for index, turn in enumerate(turns_to_summarize, start=1):
            transcript_parts.append(f"Turn {index} User: {turn.user_text}")
            transcript_parts.append(f"Turn {index} Assistant: {turn.assistant_text}")

        prior_summary = thread_memory.summary or "No prior summary."
        transcript = "\n".join(transcript_parts)

        try:
            summary_response = await self.summarizer.ainvoke(
                [
                    SystemMessage(
                        content=(
                            "Summarize the conversation into compact memory for future turns. "
                            "Keep user preferences, constraints, ingredients, decisions, "
                            "open questions, and unresolved tasks. Omit filler."
                        )
                    ),
                    HumanMessage(
                        content=(
                            f"Existing summary:\n{prior_summary}\n\n"
                            f"New turns to compress:\n{transcript}"
                        )
                    ),
                ]
            )
            thread_memory.summary = summary_response.text().strip() or prior_summary
        except Exception:
            fallback_summary = "\n".join(
                part for part in [thread_memory.summary, transcript] if part
            )
            thread_memory.summary = fallback_summary[-4000:]
