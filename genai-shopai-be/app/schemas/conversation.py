from typing import Annotated

from pydantic import BaseModel, StringConstraints

from app.schemas.chat import ChatMessage, ChatMode


class ConversationSummary(BaseModel):
    id: str
    title: str
    mode: ChatMode
    created_at: str
    updated_at: str
    message_count: int = 0
    last_message: str | None = None


class ConversationDetail(ConversationSummary):
    messages: list[ChatMessage]


class UpdateConversationRequest(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] | None = None
    mode: ChatMode | None = None


class ConversationListResponse(BaseModel):
    conversations: list[ConversationSummary]
