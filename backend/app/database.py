import os
from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+asyncpg://cheraul:cambiame_prod_2026@db:5432/cheraul_db",
)

engine = create_async_engine(DATABASE_URL, pool_pre_ping=True)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session


async def init_db() -> None:
    import app.models  # noqa: F401

    async with engine.begin() as conn:
        await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector;"))
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(
            text(
                "ALTER TABLE turnos ADD COLUMN IF NOT EXISTS pozo_id INTEGER "
                "REFERENCES pozos(id) ON DELETE CASCADE;"
            )
        )
        await conn.execute(
            text("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS dni VARCHAR(32);")
        )
        await conn.execute(
            text(
                "ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS activo BOOLEAN "
                "NOT NULL DEFAULT TRUE;"
            )
        )
        await conn.execute(
            text("ALTER TABLE eventos ADD COLUMN IF NOT EXISTS equipo VARCHAR(120);")
        )
        await conn.execute(
            text(
                "ALTER TABLE eventos ADD COLUMN IF NOT EXISTS estado VARCHAR(16) "
                "NOT NULL DEFAULT 'CERRADO';"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE alertas ADD COLUMN IF NOT EXISTS activa BOOLEAN "
                "NOT NULL DEFAULT TRUE;"
            )
        )
