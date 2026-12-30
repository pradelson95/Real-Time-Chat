from pydantic import BaseModel, Field, field_validator


class ConversationCreate(BaseModel):
    department: str = Field(min_length=2, max_length=64)
    full_name: str = Field(min_length=3, max_length=120)
    reason: str = Field(min_length=10, max_length=1000)

    @field_validator("full_name", "reason")
    @classmethod
    def normalize_text(cls, value: str) -> str:
        return value.strip()


class AgentSummary(BaseModel):
    full_name: str


class ConversationCreateResponse(BaseModel):
    conversation_id: str | None = None
    queue_request_id: str | None = None
    participant_token: str
    agent: AgentSummary | None = None
    waiting: bool = False
    queue_position: int | None = None


class ActiveConversationRead(BaseModel):
    conversation_id: str
    requester_name: str
    reason: str
    department_name: str


class TransferRequest(BaseModel):
	target_agent_id: str = Field(min_length=36, max_length=36)


class ConversationFeedbackCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=1000)

    @field_validator("comment")
    @classmethod
    def normalize_comment(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None