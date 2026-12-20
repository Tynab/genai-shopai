from fastapi import APIRouter, Depends, HTTPException, status

from app.config import get_settings
from app.rate_limit import RateLimiter
from app.schemas.chat import ChatRequest, ChatResponse
from app.services import auth_service
from app.services.chat_service import ConversationFullError, ConversationNotFoundError, handle_chat

router = APIRouter(prefix="/api/chat", tags=["chat"])

limiter = RateLimiter(get_settings().chat_rate_limit_per_minute)


@router.post("", response_model=ChatResponse)
def chat(payload: ChatRequest, user: dict = Depends(auth_service.require_user)):
    limiter.check(user["id"], "Bạn gửi tin nhắn hơi nhanh, đợi một chút rồi thử lại nhé.")
    try:
        return handle_chat(payload, user)
    except ConversationNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ConversationFullError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
