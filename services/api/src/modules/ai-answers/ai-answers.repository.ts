import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { DataSource, type EntityManager } from "typeorm";
import {
	AI_REQUEST_LEASE_MS,
	AI_REQUEST_LIMIT_MS,
	type StoredAnswer,
	type StoredGeneration,
} from "./ai-answers.types";
import type { FeedbackRating } from "./ai-feedback.policy";

import type { ChatWebSource } from "./chat-web-search";

export type ChatTurn = {
	answer_id?: string | null;
	request_hash: string;
	conversation_id: string;
	question: string;
	general_answer: string | null;
	web_sources?: ChatWebSource[] | null;
};

@Injectable()
export class AiAnswersRepository {
	constructor(private readonly db: DataSource) {}

	async rateGeneralTurn(
		manager: EntityManager,
		userId: string,
		requestId: string,
		rating: FeedbackRating
	) {
		const [turn]: Array<{
			id: string;
			previous_id: string | null;
			previous_rating: FeedbackRating | null;
			question: string;
			general_answer: string;
		}> = await manager.query(
			`WITH prior AS (
				SELECT general_feedback_id, general_rating FROM ai_chat_turns
				WHERE user_id=$1 AND request_id=$2 AND general_answer IS NOT NULL
					AND expires_at>clock_timestamp()
				FOR UPDATE
			), rated AS (
				UPDATE ai_chat_turns AS t SET general_rating=$3,
					general_feedback_id=COALESCE(prior.general_feedback_id,gen_random_uuid())
				FROM prior WHERE t.user_id=$1 AND t.request_id=$2
				RETURNING t.general_feedback_id AS id, prior.general_feedback_id AS previous_id,
					prior.general_rating AS previous_rating, t.question, t.general_answer
			) SELECT * FROM rated`,
			[userId, requestId, rating]
		);
		return turn;
	}

	async findChatTurn(userId: string, requestId: string): Promise<ChatTurn | undefined> {
		const [row]: ChatTurn[] = await this.db.query(
			"SELECT * FROM ai_chat_turns WHERE user_id=$1 AND request_id=$2 AND expires_at>clock_timestamp()",
			[userId, requestId]
		);
		return row;
	}

	async chatHistory(userId: string, conversationId: string): Promise<ChatTurn[]> {
		return this.db.query(
			`SELECT request_hash,conversation_id,question,general_answer,answer_id FROM ai_chat_turns
			 WHERE user_id=$1 AND conversation_id=$2 AND expires_at>clock_timestamp()
			 ORDER BY created_at DESC,request_id DESC LIMIT 4`,
			[userId, conversationId]
		);
	}

	async saveChatTurn(
		manager: EntityManager,
		userId: string,
		leaseId: string,
		requestId: string,
		row: ChatTurn,
		answerId: string | null,
		signal: AbortSignal
	): Promise<void> {
		await this.assertLease(manager, userId, leaseId);
		await manager.query(
			`DELETE FROM ai_chat_turns WHERE (user_id,request_id) IN (
				SELECT user_id,request_id FROM ai_chat_turns WHERE expires_at<=clock_timestamp()
				ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
			)`
		);
		if (signal.aborted) throw signal.reason;
		const written: Array<{ request_id: string }> = await manager.query(
			`INSERT INTO ai_chat_turns(user_id,request_id,request_hash,conversation_id,question,general_answer,answer_id,web_sources)
			 VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
			 ON CONFLICT(user_id,request_id) DO UPDATE SET request_hash=excluded.request_hash,
			   conversation_id=excluded.conversation_id, question=excluded.question,
			   general_answer=excluded.general_answer, answer_id=excluded.answer_id, web_sources=excluded.web_sources,
			   created_at=excluded.created_at, expires_at=excluded.expires_at,
			   general_rating=NULL, general_feedback_id=NULL
			 WHERE ai_chat_turns.expires_at<=clock_timestamp()
			 RETURNING request_id`,
			[
				userId,
				requestId,
				row.request_hash,
				row.conversation_id,
				row.question,
				row.general_answer,
				answerId,
				row.web_sources ? JSON.stringify(row.web_sources) : null,
			]
		);
		if (written.length !== 1) throw new Error("AI chat request is already recorded");
		if (signal.aborted) throw signal.reason;
	}

	async saveGeneralTurn(
		userId: string,
		leaseId: string,
		requestId: string,
		row: ChatTurn,
		signal: AbortSignal
	) {
		await this.db.transaction(async (manager) => {
			await manager.query("SET LOCAL statement_timeout='1500ms'");
			await this.saveChatTurn(manager, userId, leaseId, requestId, row, null, signal);
		});
	}

	async findByRequest(userId: string, requestId: string): Promise<StoredAnswer | undefined> {
		const [row]: StoredAnswer[] = await this.db.query(
			"SELECT * FROM ai_answers WHERE user_id=$1 AND request_id=$2 AND expires_at>clock_timestamp()",
			[userId, requestId]
		);
		return row;
	}

	async findForOwner(userId: string, answerId: string): Promise<StoredAnswer | undefined> {
		const [row]: StoredAnswer[] = await this.db.query(
			"SELECT * FROM ai_answers WHERE user_id=$1 AND id=$2 AND expires_at>clock_timestamp()",
			[userId, answerId]
		);
		return row;
	}

	async conversationQuestions(userId: string, answerIds: string[]): Promise<string[]> {
		const rows: Array<{ question: string }> = await this.db.query(
			`SELECT a.question FROM unnest($2::uuid[]) WITH ORDINALITY AS turn(id, position)
			 JOIN ai_answers a ON a.id=turn.id
			 WHERE a.user_id=$1 AND a.expires_at>clock_timestamp()
			 ORDER BY turn.position`,
			[userId, answerIds]
		);
		return rows.map(({ question }) => question);
	}

	async acquire(userId: string): Promise<string | null> {
		const leaseId = randomUUID();
		const rows: Array<{ lease_id: string }> = await this.db.query(
			`INSERT INTO ai_answer_request_limits(user_id,next_request_at,lease_id,lease_until)
			 VALUES($1,clock_timestamp()+$3::int*interval '1 ms',$2,clock_timestamp()+$4::int*interval '1 ms')
			 ON CONFLICT(user_id) DO UPDATE SET next_request_at=excluded.next_request_at,
			 lease_id=excluded.lease_id,lease_until=excluded.lease_until
			 WHERE ai_answer_request_limits.next_request_at<=clock_timestamp()
			   AND ai_answer_request_limits.lease_until<=clock_timestamp()
			 RETURNING lease_id`,
			[userId, leaseId, AI_REQUEST_LIMIT_MS, AI_REQUEST_LEASE_MS]
		);
		return rows.length ? leaseId : null;
	}

	async release(userId: string, leaseId: string): Promise<void> {
		await this.db.query(
			`UPDATE ai_answer_request_limits SET lease_until=clock_timestamp(),lease_id=NULL
			 WHERE user_id=$1 AND lease_id=$2`,
			[userId, leaseId]
		);
	}

	async purgeExpired(manager = this.db.manager, limit = 100): Promise<void> {
		// Bound cleanup work and skip rows another API instance is already purging.
		await manager.query(
			`
			DELETE FROM ai_answers WHERE id IN (
				SELECT id FROM ai_answers WHERE expires_at<=clock_timestamp()
				ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
			)`,
			[limit]
		);
	}

	async save(
		manager: EntityManager,
		userId: string,
		leaseId: string,
		requestId: string,
		row: Omit<StoredAnswer, "id" | "generation" | "retrieval_config_version">,
		generation: StoredGeneration,
		retrievalConfigVersion: string
	): Promise<StoredAnswer> {
		await this.assertLease(manager, userId, leaseId);
		await this.purgeExpired(manager);
		await manager.query(
			"DELETE FROM ai_answers WHERE user_id=$1 AND request_id=$2 AND expires_at<=clock_timestamp()",
			[userId, requestId]
		);
		const [saved]: StoredAnswer[] = await manager.query(
			`INSERT INTO ai_answers(user_id,request_id,request_hash,locale,answer,retrieved_evidence,
			 cited_chunk_ids,generation,retrieval_config_version,question)
			 VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::uuid[],$8::jsonb,$9,$10) RETURNING *`,
			[
				userId,
				requestId,
				row.request_hash,
				row.locale,
				row.answer,
				JSON.stringify(row.retrieved_evidence),
				row.cited_chunk_ids,
				JSON.stringify(generation),
				retrievalConfigVersion,
				row.question,
			]
		);
		return saved;
	}

	private async assertLease(manager: EntityManager, userId: string, leaseId: string) {
		const [lease]: Array<{ lease_id: string }> = await manager.query(
			`SELECT lease_id FROM ai_answer_request_limits
			 WHERE user_id=$1 AND lease_id=$2 AND lease_until>clock_timestamp() FOR UPDATE`,
			[userId, leaseId]
		);
		if (!lease) throw new Error("AI answer request lease expired");
	}
}
