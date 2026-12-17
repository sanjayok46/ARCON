"""Local persistent storage for ARCON conversations and explicit memories."""
import os, sqlite3, json, uuid
from pathlib import Path
from contextlib import contextmanager

DB_PATH = Path(os.environ.get("ARCON_DB_PATH", str(Path(__file__).resolve().parents[2] / "arcon.sqlite3")))

@contextmanager
def db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS conversations (
          id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS memories (
          id TEXT PRIMARY KEY, content TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        """)
        conn.execute("PRAGMA foreign_keys=ON")
        yield conn
        conn.commit()
    finally: conn.close()

def save_turns(messages: list[dict]) -> str | None:
    if not messages: return None
    with db() as c:
        row = c.execute("SELECT id FROM conversations ORDER BY updated_at DESC LIMIT 1").fetchone()
        cid = row["id"] if row else str(uuid.uuid4())
        if not row:
            first = next((m["content"] for m in messages if m["role"] == "user"), "ARCON conversation")
            title = first[:72].replace("\n", " ") or "ARCON conversation"
            c.execute("INSERT INTO conversations(id,title) VALUES(?,?)", (cid,title))
        for m in messages:
            if m.get("role") in ("user", "assistant") and m.get("content"):
                c.execute("INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)", (cid,m["role"],m["content"][:8000]))
        c.execute("UPDATE conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?", (cid,))
        return cid

def recent_memories(limit=30):
    with db() as c:
        return [dict(r) for r in c.execute("SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?", (limit,))]

def add_memory(content: str, category: str = "general"):
    mid = str(uuid.uuid4())
    with db() as c: c.execute("INSERT INTO memories(id,content,category) VALUES(?,?,?)", (mid,content,category))
    return mid

def put_secret(name: str, value: str):
    with db() as c:
        c.execute("CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)")
        c.execute("INSERT INTO secrets(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", (name,value))

def get_secret(name: str):
    with db() as c:
        c.execute("CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)")
        row=c.execute("SELECT value FROM secrets WHERE name=?", (name,)).fetchone()
        return row["value"] if row else None

def delete_secret(name: str):
    with db() as c:
        c.execute("CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)")
        c.execute("DELETE FROM secrets WHERE name=?", (name,))


def recent_messages(limit=30):
    with db() as c:
        rows=c.execute("SELECT role,content,created_at FROM messages ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [dict(r) for r in reversed(rows)]
