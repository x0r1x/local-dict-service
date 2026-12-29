from dict_service.domain.models import Dictionary
from dict_service.domain.scd.base import ScdStrategy
from dict_service.domain.scd.scd1.strategy import Scd1Strategy
from dict_service.domain.scd.scd2.strategy import Scd2Strategy


def strategy_for(dictionary: Dictionary, timezone: str = "Europe/Moscow") -> ScdStrategy:
    if dictionary.historized:
        return Scd2Strategy(timezone)
    return Scd1Strategy()
