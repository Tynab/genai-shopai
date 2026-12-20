from typing import Annotated

from pydantic import BaseModel, EmailStr, Field, StringConstraints

# PBKDF2 băm lại toàn bộ mật khẩu ở mỗi vòng: chặn mật khẩu quá dài để không bị dùng làm đòn làm chậm server.
Password = Annotated[str, Field(min_length=8, max_length=128)]


class UserPublic(BaseModel):
    id: str
    email: EmailStr
    display_name: str


class RegisterRequest(BaseModel):
    email: EmailStr
    password: Password
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]


class LoginRequest(BaseModel):
    email: EmailStr
    password: Annotated[str, Field(min_length=1, max_length=128)]


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserPublic
