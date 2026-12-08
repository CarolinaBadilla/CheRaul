from datetime import datetime, timezone

from pgvector.sqlalchemy import Vector
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Turno(Base):
    __tablename__ = "turnos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    pozo: Mapped[str] = mapped_column(String(120), nullable=False)
    set_fractura: Mapped[str] = mapped_column(String(64), nullable=False)
    etapa_actual: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    eventos: Mapped[list["Evento"]] = relationship(
        back_populates="turno", cascade="all, delete-orphan"
    )
    alertas: Mapped[list["Alerta"]] = relationship(
        back_populates="turno", cascade="all, delete-orphan"
    )


class Evento(Base):
    __tablename__ = "eventos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    turno_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("turnos.id", ondelete="CASCADE"), nullable=False, index=True
    )
    operador: Mapped[str] = mapped_column(String(120), nullable=False)
    usuario_rol: Mapped[str] = mapped_column(String(32), nullable=False, default="supervisor")
    mensaje_original: Mapped[str] = mapped_column(Text, nullable=False)
    resumen_tecnico: Mapped[str] = mapped_column(Text, nullable=False)
    categoria: Mapped[str] = mapped_column(String(32), nullable=False)
    npt_minutos: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    foto_url: Mapped[str | None] = mapped_column(String(255), nullable=True)
    hash_integridad: Mapped[str] = mapped_column(String(64), nullable=False)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(1536), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    turno: Mapped["Turno"] = relationship(back_populates="eventos")


class Alerta(Base):
    __tablename__ = "alertas"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    turno_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("turnos.id", ondelete="CASCADE"), nullable=False, index=True
    )
    eje: Mapped[str] = mapped_column(String(32), nullable=False)
    severidad: Mapped[str] = mapped_column(String(16), nullable=False)
    titulo: Mapped[str] = mapped_column(String(200), nullable=False)
    descripcion: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    turno: Mapped["Turno"] = relationship(back_populates="alertas")


class SOP(Base):
    __tablename__ = "sops"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    titulo: Mapped[str] = mapped_column(String(200), nullable=False)
    categoria: Mapped[str] = mapped_column(String(32), nullable=False)
    contenido: Mapped[str] = mapped_column(Text, nullable=False)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(1536), nullable=True)
