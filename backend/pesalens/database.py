import sqlite3
from pathlib import Path

import psycopg
from psycopg.rows import dict_row


class DatabaseRow(dict):
    def __getitem__(self, key):
        if isinstance(key, int):
            return tuple(self.values())[key]
        return super().__getitem__(key)


def database_row(cursor):
    make_row = dict_row(cursor)
    return lambda values: DatabaseRow(make_row(values))


class SQLiteConnection(sqlite3.Connection):
    insertion_order = "rowid"

    def begin_read(self):
        self.execute("BEGIN")

    def begin_write(self):
        self.execute("BEGIN IMMEDIATE")

    def insert_id(self, statement, parameters):
        return self.execute(statement, parameters).lastrowid


class PostgreSQLConnection:
    insertion_order = "position"

    def __init__(self, connection: psycopg.Connection):
        self.connection = connection

    def execute(self, statement, parameters=None):
        # Statements are internal SQL using SQLite's placeholder convention, never user SQL.
        return self.connection.execute(statement.replace("?", "%s"), parameters, prepare=False)

    def begin_read(self):
        self.connection.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")

    def begin_write(self):
        self.connection.execute("BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE")
        # Preserve the demo's single-writer transactions across processes and pool connections.
        self.connection.execute("SELECT pg_advisory_xact_lock(736482901)")

    def insert_id(self, statement, parameters):
        return self.execute(statement + " RETURNING id", parameters).fetchone()["id"]

    def initialize(self):
        self.begin_write()
        self.connection.execute(
            (Path(__file__).with_name("postgres.sql")).read_text(), prepare=False
        )
        version = self.connection.execute(
            "SELECT version FROM schema_version WHERE singleton=1"
        ).fetchone()
        if version and version["version"] != 1:
            raise RuntimeError("Unsupported PesaLens PostgreSQL schema version.")
        self.connection.execute(
            "INSERT INTO schema_version VALUES (1,1) ON CONFLICT(singleton) DO NOTHING"
        )


def connect_postgres(url: str):
    return psycopg.connect(
        url,
        autocommit=True,
        row_factory=database_row,
        connect_timeout=10,
        options="-c search_path=pesalens -c statement_timeout=10000 -c lock_timeout=10000",
    )
