import type { ServerResponse } from "node:http";
import {
	Body,
	Controller,
	Delete,
	Get,
	Header,
	HttpCode,
	Param,
	ParseUUIDPipe,
	Patch,
	Post,
	Query,
	Res,
	UploadedFile,
	UseGuards,
	UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
	ApiBearerAuth,
	ApiBody,
	ApiConsumes,
	ApiOperation,
	ApiResponse,
	ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../auth/jwt.strategy";
import { UserRole } from "../users/entities/user.entity";
// biome-ignore lint/style/useImportType: runtime DTO validation metadata
import {
	DeleteSourceDto,
	EditSourceDto,
	ImportSourceDto,
	ListSourcesDto,
	PublishSourceDto,
	RestoreSourceDto,
	ReviewSourceRightsDto,
	RevisionDto,
	UploadSourceDto,
} from "./dto/source.dto";
// biome-ignore lint/style/useImportType: Nest injection
import { SurvivalDocumentsService } from "./survival-documents.service";

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: 422 });
const upload = FileInterceptor("file");
const multipart = {
	schema: {
		type: "object",
		required: ["file", "metadata"],
		properties: {
			file: { type: "string", format: "binary" },
			metadata: { type: "string", description: "JSON SourceMetadataDto" },
			expectedDocumentRevision: { type: "integer" },
		},
	},
};
@ApiTags("admin-survival-documents")
@ApiBearerAuth()
@ApiResponse({ status: 401, description: "Authentication required" })
@ApiResponse({ status: 403, description: "Admin required" })
@ApiResponse({ status: 409, description: "Duplicate PDF, stale revision or illegal transition" })
@ApiResponse({ status: 413, description: "Upload too large" })
@ApiResponse({ status: 422, description: "Invalid metadata, rights or PDF" })
@Controller("admin/survival-documents")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class SurvivalDocumentsController {
	constructor(private readonly documents: SurvivalDocumentsService) {}
	@Get()
	@ApiOperation({ summary: "List source documents by latest version metadata and status" })
	list(@Query() query: ListSourcesDto) {
		return this.documents.list(query);
	}
	@Get(":id")
	@ApiOperation({ summary: "Read exact-version history, provenance and audit" })
	detail(@Param("id", uuid) id: string) {
		return this.documents.detail(id);
	}
	@Delete(":id")
	@HttpCode(204)
	@ApiOperation({ summary: "Permanently delete a document and its versions" })
	remove(
		@Param("id", uuid) id: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Query() dto: DeleteSourceDto
	) {
		return this.documents.remove(actor.userId, id, dto.expectedRevision);
	}
	@Get(":id/versions")
	@ApiOperation({ summary: "Read complete immutable version history" })
	async versions(@Param("id", uuid) id: string) {
		return (await this.documents.detail(id)).versions;
	}
	@Post(":id/versions/:versionId/rights")
	@HttpCode(200)
	reviewRights(
		@Param("id", uuid) id: string,
		@Param("versionId", uuid) versionId: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: ReviewSourceRightsDto
	) {
		return this.documents.reviewRights(actor.userId, id, versionId, dto);
	}
	@Post()
	@ApiOperation({ summary: "Upload private PDF and create unreviewed draft v1" })
	@ApiConsumes("multipart/form-data")
	@ApiBody(multipart)
	@UseInterceptors(upload)
	create(
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: UploadSourceDto,
		@UploadedFile() file?: Express.Multer.File
	) {
		return this.documents.upload(actor.userId, dto, file);
	}
	@Post("import-url")
	@ApiOperation({ summary: "Import a private PDF from a public HTTPS URL as a draft" })
	importUrl(@CurrentUser() actor: AuthenticatedUser, @Body() dto: ImportSourceDto) {
		return this.documents.importUrl(actor.userId, dto);
	}
	@Post(":id/versions")
	@ApiOperation({ summary: "Upload a new draft with document revision protection" })
	@ApiConsumes("multipart/form-data")
	@ApiBody(multipart)
	@UseInterceptors(upload)
	newVersion(
		@Param("id", uuid) id: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: UploadSourceDto,
		@UploadedFile() file?: Express.Multer.File
	) {
		return this.documents.upload(actor.userId, dto, file, id);
	}
	@Post(":id/versions/import-url")
	@ApiOperation({ summary: "Import a new draft from HTTPS with document revision protection" })
	importVersion(
		@Param("id", uuid) id: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: ImportSourceDto
	) {
		return this.documents.importUrl(actor.userId, dto, id);
	}
	@Get(":id/versions/:versionId/file")
	@ApiOperation({ summary: "Download private original; Admin authentication required" })
	@Header("Cache-Control", "private, no-store")
	@Header("X-Content-Type-Options", "nosniff")
	@Header("Content-Security-Policy", "sandbox; default-src 'none'")
	async file(
		@Param("id", uuid) id: string,
		@Param("versionId", uuid) versionId: string,
		@Res() response: ServerResponse
	): Promise<void> {
		const file = await this.documents.file(id, versionId);
		if (response.destroyed) return;
		response.setHeader("Content-Type", "application/pdf");
		response.setHeader(
			"Content-Disposition",
			`attachment; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(file.filename)}`
		);
		response.setHeader("Content-Length", file.bytes.length);
		response.end(file.bytes);
	}
	@Patch(":id/versions/:versionId/metadata")
	@ApiOperation({ summary: "Edit draft-only provenance" })
	metadata(
		@Param("id", uuid) id: string,
		@Param("versionId", uuid) versionId: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: EditSourceDto
	) {
		return this.documents.change(actor.userId, id, versionId, { action: "metadata", dto });
	}
	@Post(":id/versions/:versionId/publish")
	@ApiOperation({ summary: "Publish an eligible draft and queue regeneration context" })
	publish(
		@Param("id", uuid) id: string,
		@Param("versionId", uuid) versionId: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: PublishSourceDto
	) {
		return this.documents.change(actor.userId, id, versionId, { action: "publish", dto });
	}
	@Post(":id/versions/:versionId/prepare")
	@ApiOperation({
		summary: "Confirm exact draft source and schedule private knowledge preparation",
	})
	prepare(
		@Param("id", uuid) id: string,
		@Param("versionId", uuid) versionId: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: PublishSourceDto
	) {
		return this.documents.change(actor.userId, id, versionId, { action: "prepare", dto });
	}
	@Post(":id/versions/:versionId/restore")
	@ApiOperation({ summary: "Restore an eligible historical PDF as a new private draft" })
	restore(
		@Param("id", uuid) id: string,
		@Param("versionId", uuid) versionId: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: RestoreSourceDto
	) {
		return this.documents.restore(actor.userId, id, versionId, dto);
	}
	@Post(":id/versions/:versionId/archive")
	@ApiOperation({ summary: "Stop use of current publication without deleting provenance" })
	archive(
		@Param("id", uuid) id: string,
		@Param("versionId", uuid) versionId: string,
		@CurrentUser() actor: AuthenticatedUser,
		@Body() dto: RevisionDto
	) {
		return this.documents.change(actor.userId, id, versionId, { action: "archive", dto });
	}
}
