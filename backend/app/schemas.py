from typing import List, Optional, Union

from pydantic import BaseModel


class CreatePlanRequest(BaseModel):
    year: Union[str, int]
    name: Optional[str] = None
    example: Optional[str] = None


class RunRequest(BaseModel):
    revision: int
    scenario_codes: List[str]


class FactRequest(BaseModel):
    indicator: str
    scenario: str
    territory: str
    date: str
    value: Union[str, int, float]
    source: str
