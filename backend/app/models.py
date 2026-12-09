from datetime import date, datetime, timezone

from pgvector.sqlalchemy import Vector
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Pozo(Base):
    __tablename__ = "pozos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    codigo: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    nombre: Mapped[str] = mapped_column(String(160), nullable=False)
    set_activo: Mapped[str] = mapped_column(String(64), nullable=False)
    etapa_actual: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    estado: Mapped[str] = mapped_column(String(16), nullable=False, default="ACTIVO")
    fecha_cierre: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    turnos: Mapped[list["Turno"]] = relationship(
        back_populates="pozo_rel", cascade="all, delete-orphan"
    )
    asignaciones: Mapped[list["AsignacionPozo"]] = relationship(
        back_populates="pozo", cascade="all, delete-orphan"
    )


class Usuario(Base):
    __tablename__ = "usuarios"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    legajo: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    dni: Mapped[str | None] = mapped_column(String(32), unique=True, index=True, nullable=True)
    nombre: Mapped[str] = mapped_column(String(120), nullable=False)
    cargo: Mapped[str] = mapped_column(String(120), nullable=False)
    rol: Mapped[str] = mapped_column(
        String(32), nullable=False
    )  # SUPERVISOR | HSE | MANTENIMIENTO | GERENCIA | ADMIN
    pin_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    asignaciones: Mapped[list["AsignacionPozo"]] = relationship(
        back_populates="usuario", cascade="all, delete-orphan"
    )


class AsignacionPozo(Base):
    __tablename__ = "asignaciones_pozo"
    __table_args__ = (UniqueConstraint("usuario_id", "pozo_id", name="uq_usuario_pozo"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    usuario_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("usuarios.id", ondelete="CASCADE"), nullable=False, index=True
    )
    pozo_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("pozos.id", ondelete="CASCADE"), nullable=False, index=True
    )
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    usuario: Mapped["Usuario"] = relationship(back_populates="asignaciones")
    pozo: Mapped["Pozo"] = relationship(back_populates="asignaciones")


class Turno(Base):
    __tablename__ = "turnos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    pozo_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("pozos.id", ondelete="CASCADE"), nullable=True, index=True
    )
    pozo: Mapped[str] = mapped_column(String(120), nullable=False)
    set_fractura: Mapped[str] = mapped_column(String(64), nullable=False)
    etapa_actual: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    pozo_rel: Mapped["Pozo | None"] = relationship(back_populates="turnos")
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
    equipo: Mapped[str | None] = mapped_column(String(120), nullable=True)
    estado: Mapped[str] = mapped_column(String(16), nullable=False, default="CERRADO")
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
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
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


class Equipo(Base):
    __tablename__ = "equipos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    qr_token: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    codigo_interno: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    nombre: Mapped[str] = mapped_column(String(160), nullable=False)
    categoria: Mapped[str] = mapped_column(String(64), nullable=False)
    marca_modelo: Mapped[str | None] = mapped_column(String(160), nullable=True)
    numero_serie: Mapped[str | None] = mapped_column(String(120), nullable=True)
    fecha_compra: Mapped[date | None] = mapped_column(Date, nullable=True)
    proximo_mantenimiento: Mapped[date | None] = mapped_column(Date, nullable=True)
    estado: Mapped[str] = mapped_column(String(32), nullable=False, default="OPERATIVO")
    pozo_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("pozos.id", ondelete="SET NULL"), nullable=True, index=True
    )
    notas_tecnicas: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now(), nullable=False
    )

    pozo: Mapped["Pozo | None"] = relationship()
