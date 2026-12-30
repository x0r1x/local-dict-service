from datetime import UTC, datetime

import pytest

from dict_service.domain.errors import ValidationError
from dict_service.domain.scd.scd2.strategy import require_zoned_moment


def test_zoned_moment_converts_offset_to_utc_and_rejects_naive() -> None:
    assert require_zoned_moment("2024-06-10T13:00:00+03:00") == datetime(2024, 6, 10, 10, 0)
    assert require_zoned_moment("2024-06-10T10:00:00Z") == datetime(2024, 6, 10, 10, 0)
    assert require_zoned_moment(datetime(2024, 6, 10, 13, 0, tzinfo=UTC)) == datetime(2024, 6, 10, 13, 0)
    with pytest.raises(ValidationError, match="часовой пояс"):
        require_zoned_moment("2024-06-10T13:00:00")
    with pytest.raises(ValidationError, match="часовой пояс"):
        require_zoned_moment(datetime(2024, 6, 10, 13, 0))
