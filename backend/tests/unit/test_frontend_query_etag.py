from pathlib import Path

REPO = Path(__file__).resolve().parents[3]


def test_frontend_query_keys_and_if_match_replace_client_etag_map() -> None:
    etag = (REPO / "frontend/src/shared/api/etag.ts").read_text()
    client = (REPO / "frontend/src/shared/api/client.ts").read_text()
    package = (REPO / "frontend/package.json").read_text()
    bundle = (REPO / "frontend/scripts/check-bundle.mjs").read_text()
    tsconfig = (REPO / "frontend/tsconfig.json").read_text()
    query_keys = REPO / "frontend/src/shared/api/queryKeys.ts"

    assert query_keys.is_file()
    keys = query_keys.read_text()
    assert "export const queryKeys" in keys
    assert "RecordsParams" in keys
    assert "URLSearchParams" not in keys
    assert "ifMatchFor" in etag
    assert "new Map" not in etag
    assert "rememberEtag" not in etag
    assert "currentEtag" not in etag
    assert "ifMatchFor" in client
    assert "rememberEtag" not in client
    assert "currentEtag" not in client
    assert '"@tanstack/react-query": "5.109.0"' in package
    assert "99341" in bundle
    assert "127743" in bundle
    assert "**/*-probe.tsx" in tsconfig
