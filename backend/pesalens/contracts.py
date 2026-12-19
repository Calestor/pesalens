from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, field_validator


def minor_units(value: str) -> int:
    try:
        amount = Decimal(value)
    except InvalidOperation as error:
        raise ValueError("Amount must be a decimal string.") from error
    if not amount.is_finite() or amount <= 0 or amount > Decimal("999999999999.99"):
        raise ValueError("Amount must be positive, finite and within the supported demo range.")
    if amount != amount.quantize(Decimal("0.01")):
        raise ValueError("Amount cannot have fractional cents.")
    return int(amount * 100)


class C2BConfirmation(BaseModel):
    model_config = ConfigDict(extra="allow", str_strip_whitespace=True)

    TransactionType: Literal["Pay Bill"]
    TransID: str = Field(pattern=r"^DEMO[A-Z0-9]{7}$")
    TransTime: str = Field(min_length=14, max_length=14)
    TransAmount: str = Field(max_length=32)
    BusinessShortCode: Literal["600000"]
    BillRefNumber: str = Field(pattern=r"^DEMO-\d{3}$")
    MSISDN: str = Field(pattern=r"^254000000\d{3}$")

    @field_validator("TransAmount")
    @classmethod
    def validate_amount(cls, value: str) -> str:
        minor_units(value)
        return value

    @field_validator("TransTime")
    @classmethod
    def validate_time(cls, value: str) -> str:
        if len(value) != 14 or not value.isascii() or not value.isdigit():
            raise ValueError("TransTime must use YYYYMMDDhhmmss.")
        datetime.strptime(value, "%Y%m%d%H%M%S")
        return value

    def occurred_at(self) -> str:
        return (
            datetime.strptime(self.TransTime, "%Y%m%d%H%M%S")
            .replace(tzinfo=ZoneInfo("Africa/Nairobi"))
            .isoformat()
        )


class BankPosting(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    entry_id: str = Field(pattern=r"^DEMO-POST-\d{3}$")
    external_reference: str = Field(pattern=r"^DEMO[A-Z0-9]{7}$")
    account_reference: str = Field(pattern=r"^DEMO-\d{3}$")
    amount: str = Field(max_length=32)
    currency: Literal["KES"]
    direction: Literal["credit"]
    status: Literal["posted"]
    posted_at: datetime

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, value: str) -> str:
        minor_units(value)
        return value

    @field_validator("posted_at")
    @classmethod
    def validate_time(cls, value: datetime) -> datetime:
        if value.utcoffset() is None:
            raise ValueError("Bank posting time must include a timezone.")
        return value
