from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, Field, field_validator

MAX_MESSAGE_LENGTH = 2000


class ChatMode(StrEnum):
    WITH_CONTEXT = "with_context"
    WITHOUT_CONTEXT = "without_context"


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=MAX_MESSAGE_LENGTH)
    conversation_id: str | None = Field(default=None, max_length=64)
    # Không gửi: cuộc trò chuyện cũ giữ chế độ đã lưu, cuộc trò chuyện mới mặc định nhớ ngữ cảnh.
    mode: ChatMode | None = None

    @field_validator("message")
    @classmethod
    def strip_message(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Tin nhắn không được để trống")
        if "\x00" in value:
            raise ValueError("Tin nhắn chứa ký tự không hợp lệ")
        return value


class ChatResponse(BaseModel):
    conversation_id: str
    conversation_title: str
    mode: ChatMode
    reply: str
    used_context: bool
    source: Literal["llm", "fallback"]
    messages: list[ChatMessage]
