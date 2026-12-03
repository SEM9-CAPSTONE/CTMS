"""Private ingestion, embedding and token-count endpoints."""

import hmac
import logging
import os
import traceback
from collections.abc import Callable
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import TypeVar

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.document_editor import ComposeRequest, EditorSection, compose_pdf
from app.knowledge_ingestion import InvalidEmbedding, InvalidPdf, InvalidQuery, KnowledgeIngestionService, ModelBusy
from app.knowledge_ocr import OcrRuntimeError
from app.knowledge_models import (
    EMBEDDING_MODEL, EMBEDDING_REVISION,
    MAX_CONTEXT_BLOCKS, MAX_CONTEXT_BLOCK_BYTES, MAX_PDF_BYTES, PIPELINE_VERSION, ContextTokenRequest, ContextTokenResponse,
    IngestionRequest, IngestionResponse, PassageEmbeddingRequest, PassageEmbeddingResponse,
    PreparedIngestionResponse, QueryEmbeddingRequest, QueryEmbeddingResponse,
)

logger = logging.getLogger(__name__)
IngestionResult = TypeVar("IngestionResult", bound=PreparedIngestionResponse)


def log_ingestion_failure(error: Exception, operation: str) -> None:
    # Record code locations, never exception messages/locals, PDF text, vectors or tokens.
    frames = [f"{Path(frame.filename).name}:{frame.lineno}:{frame.name}"
              for frame in traceback.extract_tb(error.__traceback__)]
    logger.error("ingestion_failure operation=%s error_type=%s frames=%s",
                 operation, type(error).__name__, " > ".join(frames))


def require_token(x_ctms_knowledge_token: str | None = Header(default=None)) -> None:
    expected = os.environ.get("KNOWLEDGE_SERVICE_TOKEN")
    if not expected:
        raise HTTPException(503, detail={"code": "ingestion_not_configured"})
    if not x_ctms_knowledge_token or not hmac.compare_digest(expected.encode("utf-8"), x_ctms_knowledge_token.encode("utf-8")):
        raise HTTPException(401, detail={"code": "unauthorized"})


@lru_cache
def get_service() -> KnowledgeIngestionService:
    return KnowledgeIngestionService()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if os.getenv("KNOWLEDGE_WARM_RETRIEVAL_ON_STARTUP") == "true":
        await run_in_threadpool(get_service().embed_query, "trail safety")
        await run_in_threadpool(get_service().conversation_intent, "Hello!")
        await run_in_threadpool(get_service().conversation_route, "conversation readiness", [])
        logger.info("knowledge_retrieval_ready")
    yield


app = FastAPI(title="CTMS Knowledge Ingestion", version="1.0.0", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, str]:
    return {"service": "ctms-knowledge-ingestion", "status": "ok"}


@app.get("/readiness", status_code=204, dependencies=[Depends(require_token)])
def readiness(service: KnowledgeIngestionService = Depends(get_service)) -> Response:
    if service.busy:
        return Response(status_code=503, headers={"X-CTMS-Pipeline-Version": PIPELINE_VERSION, "Retry-After": "5"})
    return Response(status_code=204, headers={"X-CTMS-Pipeline-Version": PIPELINE_VERSION})


@app.post("/knowledge-chunks", response_model=IngestionResponse, dependencies=[Depends(require_token)])
def ingest(request: IngestionRequest, service: KnowledgeIngestionService = Depends(get_service)) -> IngestionResponse:
    return run_ingestion(service.generate, request)


@app.post("/knowledge-chunks/prepare", response_model=PreparedIngestionResponse, dependencies=[Depends(require_token)])
def prepare_chunks(request: IngestionRequest, service: KnowledgeIngestionService = Depends(get_service)) -> PreparedIngestionResponse:
    return run_ingestion(service.prepare, request)


@app.post("/document-editor/extract", response_model=list[EditorSection], dependencies=[Depends(require_token)])
def extract_editor_content(request: IngestionRequest, service: KnowledgeIngestionService = Depends(get_service)):
    try:
        return service.editor_content(request)
    except (InvalidPdf, ValidationError):
        raise HTTPException(422, detail={"code": "editor_extraction_unverified"}) from None
    except Exception:
        raise HTTPException(502, detail={"code": "editor_extraction_failed"}) from None


@app.post("/document-editor/compose", dependencies=[Depends(require_token)])
def compose_document(request: ComposeRequest) -> Response:
    try:
        return Response(compose_pdf(request), media_type="application/pdf")
    except InvalidPdf:
        raise HTTPException(422, detail={"code": "editor_pdf_unverified"}) from None
    except Exception:
        raise HTTPException(502, detail={"code": "editor_composition_failed"}) from None


def run_ingestion(operation: Callable[[IngestionRequest], IngestionResult], request: IngestionRequest) -> IngestionResult:
    try:
        return operation(request)
    except InvalidPdf as error:
        detail = {"code": "invalid_pdf"}
        if str(error) in {"pdf_encrypted", "pdf_no_pages", "pdf_page_limit_exceeded", "pdf_text_read_failed"}:
            detail["issue"] = str(error)
        raise HTTPException(422, detail=detail) from None
    except InvalidEmbedding as error:
        log_ingestion_failure(error, "ingest")
        raise HTTPException(502, detail={"code": "invalid_embedding"}) from None
    except ModelBusy:
        raise HTTPException(503, detail={"code": "knowledge_model_busy"}) from None
    except OcrRuntimeError as error:
        log_ingestion_failure(error, "ingest")
        raise HTTPException(503, detail={"code": "ocr_runtime_unavailable"}) from None
    except Exception as error:
        log_ingestion_failure(error, "ingest")
        # Neither source content nor model/library errors leave this trusted boundary.
        raise HTTPException(502, detail={"code": "ingestion_failed"}) from None


async def bounded_body(request: Request, max_bytes: int) -> bytes:
    body = bytearray()
    async for part in request.stream():
        if len(body) + len(part) > max_bytes:
            raise HTTPException(413, detail={"code": "payload_too_large"})
        body.extend(part)
    return bytes(body)


async def passage_body(request: Request) -> PassageEmbeddingRequest:
    body = await bounded_body(request, 4 * ((MAX_PDF_BYTES + 2) // 3))
    try:
        return PassageEmbeddingRequest.model_validate_json(body)
    except ValidationError:
        raise HTTPException(422, detail={"code": "invalid_passages"}) from None


@app.post("/passage-embeddings", response_model=PassageEmbeddingResponse, dependencies=[Depends(require_token)])
def embed_passages(
    payload: PassageEmbeddingRequest = Depends(passage_body),
    service: KnowledgeIngestionService = Depends(get_service),
) -> PassageEmbeddingResponse:
    try:
        return PassageEmbeddingResponse(embeddings=service.embed_passages(
            payload.passages, payload.configuration.embedding_dimensions,
        ))
    except ModelBusy:
        raise HTTPException(503, detail={"code": "knowledge_model_busy"}) from None
    except Exception as error:
        log_ingestion_failure(error, "embed_passages")
        raise HTTPException(502, detail={"code": "invalid_embedding"}) from None


async def query_body(request: Request) -> QueryEmbeddingRequest:
    body = await bounded_body(request, 16_384)
    try:
        return QueryEmbeddingRequest.model_validate_json(body)
    except ValidationError:
        raise HTTPException(422, detail={"code": "invalid_query"}) from None


async def context_body(request: Request) -> ContextTokenRequest:
    # The inner JSON blocks are escaped again by the HTTP JSON envelope.
    body = await bounded_body(request, MAX_CONTEXT_BLOCKS * MAX_CONTEXT_BLOCK_BYTES * 2 + 256)
    try:
        payload = ContextTokenRequest.model_validate_json(body)
        if any(not block or len(block.encode("utf-8")) > MAX_CONTEXT_BLOCK_BYTES for block in payload.blocks):
            raise HTTPException(422, detail={"code": "invalid_context"})
        return payload
    except (ValidationError, UnicodeError):
        raise HTTPException(422, detail={"code": "invalid_context"}) from None


@app.post("/query-embedding", response_model=QueryEmbeddingResponse, dependencies=[Depends(require_token)])
def embed_query(
    payload: QueryEmbeddingRequest = Depends(query_body),
    service: KnowledgeIngestionService = Depends(get_service),
) -> QueryEmbeddingResponse:
    try:
        return QueryEmbeddingResponse(embedding=service.embed_query(payload.question))
    except InvalidQuery:
        raise HTTPException(422, detail={"code": "invalid_query"}) from None
    except ModelBusy:
        raise HTTPException(503, detail={"code": "knowledge_model_busy"}) from None
    except Exception:
        raise HTTPException(502, detail={"code": "query_embedding_failed"}) from None


@app.post("/conversation-intent", dependencies=[Depends(require_token)])
def conversation_intent(
    payload: QueryEmbeddingRequest = Depends(query_body),
    service: KnowledgeIngestionService = Depends(get_service),
):
    if len(payload.question) > 40:
        raise HTTPException(422, detail={"code": "invalid_query"})
    try:
        return {
            "intent": service.conversation_intent(payload.question),
            "model": EMBEDDING_MODEL,
            "revision": EMBEDDING_REVISION,
        }
    except ModelBusy:
        raise HTTPException(503, detail={"code": "knowledge_model_busy"}) from None
    except Exception as error:
        log_ingestion_failure(error, "conversation_intent")
        raise HTTPException(502, detail={"code": "conversation_intent_unavailable"}) from None


class ConversationRouteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    question: str = Field(min_length=1, max_length=2000)
    recentQuestions: list[str] = Field(max_length=4)
    shortGeneralReply: bool = False


async def conversation_route_body(request: Request) -> ConversationRouteRequest:
    try:
        payload = ConversationRouteRequest.model_validate_json(await bounded_body(request, 16_384))
        if any(not text.strip() or len(text) > 360 or "\0" in text for text in payload.recentQuestions):
            raise ValueError()
        if "\0" in payload.question:
            raise ValueError()
        return payload
    except (ValidationError, ValueError):
        raise HTTPException(422, detail={"code": "invalid_query"}) from None


@app.post("/conversation-route", dependencies=[Depends(require_token)])
def conversation_route(
    payload: ConversationRouteRequest = Depends(conversation_route_body),
    service: KnowledgeIngestionService = Depends(get_service),
):
    try:
        return {
            "route": service.conversation_route(
                payload.question, payload.recentQuestions, payload.shortGeneralReply,
            ),
            "model": EMBEDDING_MODEL,
            "revision": EMBEDDING_REVISION,
        }
    except ModelBusy:
        raise HTTPException(503, detail={"code": "knowledge_model_busy"}) from None
    except Exception as error:
        log_ingestion_failure(error, "conversation_route")
        raise HTTPException(502, detail={"code": "conversation_route_unavailable"}) from None


@app.post("/context-token-counts", response_model=ContextTokenResponse, dependencies=[Depends(require_token)])
def context_token_counts(
    payload: ContextTokenRequest = Depends(context_body),
    service: KnowledgeIngestionService = Depends(get_service),
) -> ContextTokenResponse:
    try:
        return ContextTokenResponse(counts=service.count_context_prefixes(payload.blocks))
    except ModelBusy:
        raise HTTPException(503, detail={"code": "knowledge_model_busy"}) from None
    except Exception:
        raise HTTPException(502, detail={"code": "context_tokenization_failed"}) from None
