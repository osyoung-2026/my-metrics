# -*- coding: utf-8 -*-
"""data/*.parquet 로 SQLite 파일 my_data.db 를 (다시) 만든다. 앱은 계속 data/ 의 parquet 을 읽는다 — 이 파일은 앱이 쓰지 않는다.

    python tools/build_db.py

- data/ 는 읽기만 한다. 실행할 때마다 my_data.db 를 지우고 처음부터 만든다.
- 타입: VARCHAR → TEXT · BIGINT → INTEGER · DOUBLE → REAL · DATE → TEXT('YYYY-MM-DD', SQLite 에는 날짜 타입이 없다)
- 다 만든 뒤 테이블마다 원본 행 수 · DB 행 수 · 외래 키를 어기는 행 수를 표로 찍는다. 하나라도 어긋나면 종료 코드 1.
"""
import os
import sqlite3
import sys

import duckdb

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(HERE, "my_data.db")

# 부모 테이블이 먼저 와야 외래 키가 걸린다.
SCHEMA = [
    ("partner_universities", """
CREATE TABLE partner_universities (
    partner_id           TEXT    NOT NULL PRIMARY KEY,
    univ_name            TEXT    NOT NULL,
    country              TEXT    NOT NULL,
    region               TEXT    NOT NULL,
    quota_per_term       INTEGER NOT NULL,
    agreement_start_date TEXT    NOT NULL,
    agreement_end_date   TEXT,                -- 빈 값 = 기간 제한 없음
    language_req         TEXT    NOT NULL
)"""),
    ("applications", """
CREATE TABLE applications (
    application_id TEXT    NOT NULL PRIMARY KEY,
    student_id     TEXT    NOT NULL,          -- 같은 학생이 여러 학기에 지원할 수 있다. 학생 테이블이 없어 외래 키 없음
    term           TEXT    NOT NULL,          -- 파견 학기 (2024-1 형식)
    applied_at     TEXT    NOT NULL,
    college        TEXT    NOT NULL,
    year_level     INTEGER NOT NULL,
    gpa            REAL                       -- 빈 값 = 미산출
)"""),
    ("choices", """
CREATE TABLE choices (
    choice_id       TEXT    NOT NULL PRIMARY KEY,
    application_id  TEXT    NOT NULL REFERENCES applications (application_id),
    preference_rank INTEGER NOT NULL,
    partner_id      TEXT    NOT NULL REFERENCES partner_universities (partner_id),
    UNIQUE (application_id, preference_rank)
)"""),
    ("outcomes", """
CREATE TABLE outcomes (
    outcome_id     TEXT NOT NULL PRIMARY KEY,
    application_id TEXT NOT NULL REFERENCES applications (application_id),
    stage          TEXT NOT NULL,
    result         TEXT NOT NULL,
    partner_id     TEXT REFERENCES partner_universities (partner_id),   -- 교내선발 · 추천 철회 행은 빈 값
    stage_date     TEXT NOT NULL              -- 그 단계가 처리된 날짜 (실제 출입국일이 아니다)
)"""),
]


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if os.path.exists(DB):
        os.remove(DB)
    src = duckdb.connect()
    db = sqlite3.connect(DB)
    db.execute("PRAGMA foreign_keys = ON")

    rows = []
    for name, ddl in SCHEMA:
        db.execute(ddl)
        path = os.path.join(HERE, "data", f"{name}.parquet").replace("\\", "/")
        cols = [c[0] for c in src.execute(f"DESCRIBE SELECT * FROM '{path}'").fetchall()]
        data = [tuple(str(v) if hasattr(v, "isoformat") else v for v in r)
                for r in src.execute(f"SELECT {', '.join(cols)} FROM '{path}'").fetchall()]
        db.executemany(f"INSERT INTO {name} ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", data)
        rows.append((name, len(data)))
    db.commit()

    violations = {}
    for r in db.execute("PRAGMA foreign_key_check").fetchall():
        violations[r[0]] = violations.get(r[0], 0) + 1

    print(f"{'테이블':<22}{'원본 행 수':>10}{'DB 행 수':>10}{'외래 키 위반':>12}")
    bad = False
    for name, n_src in rows:
        n_db = db.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
        v = violations.get(name, 0)
        bad |= n_db != n_src or v != 0
        print(f"{name:<22}{n_src:>10,}{n_db:>10,}{v:>12,}")
    db.close()
    print(f"\n{DB}  ({os.path.getsize(DB):,} 바이트)")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
