import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useRouteTerrain } from "../../route-safety/hooks/useRouteTerrain";
import type { CreateRouteError } from "../hooks/useCreateTrekkingRoute";
import {
	CREATE_TREKKING_ROUTE_DEFAULT_VALUES,
	type CreateTrekkingRouteFormValues,
	createTrekkingRouteFormSchema,
	toCreateTrekkingRouteInput,
} from "../schema/create-trekking-route.schema";
import {
	type CreateTrekkingRouteInput,
	type CreatedTrekkingRoute,
	ROUTE_SAVE_INTENTS,
	type RouteDrawing,
	type RouteSaveIntent,
} from "../types";
import { AccessDiscoveryNotice, type AccessDiscoveryReport } from "./AccessDiscoveryNotice";
import { RouteFormActions } from "./RouteFormActions";
import { RouteGeometryEditor } from "./RouteGeometryEditor";
import {
	type DestinationView,
	type IncidentDiscovery,
	IncidentNotices,
	RoutePlanner,
} from "./RoutePlanner";

interface Props {
	route?: CreatedTrekkingRoute;
	onCancel?: () => void;
	isSubmitting: boolean;
	isSendingForApproval?: boolean;
	error: CreateRouteError | null;
	onSubmit: (payload: CreateTrekkingRouteInput) => Promise<unknown>;
	onSubmitForApproval?: (payload: CreateTrekkingRouteInput) => Promise<unknown>;
}

const inputClass =
	"mt-1 w-full rounded-xl border border-[#cbd9ce] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#164027] focus:ring-2 focus:ring-[#164027]/10";

export function CreateTrekkingRouteForm({
	route,
	onCancel,
	isSubmitting,
	isSendingForApproval = false,
	error,
	onSubmit,
	onSubmitForApproval,
}: Props) {
	const {
		register,
		control,
		handleSubmit,
		getValues,
		setValue,
		setFocus,
		formState: { errors },
	} = useForm<CreateTrekkingRouteFormValues>({
		resolver: zodResolver(createTrekkingRouteFormSchema),
		defaultValues: route
			? {
					name: route.name,
					description: route.description ?? "",
					difficulty: route.difficulty,
					geometry: route.geometry,
					expectedDurationMinutes: String(route.expectedDurationMinutes),
				}
			: CREATE_TREKKING_ROUTE_DEFAULT_VALUES,
	});
	const geometry = useWatch({ control, name: "geometry" });
	const duration = useWatch({ control, name: "expectedDurationMinutes" });
	const [geometryBlocked, setGeometryBlocked] = useState(false);
	const blockedRef = useRef(false);
	const drawingRef = useRef<RouteDrawing | undefined>(route?.drawing);
	const [source, setSource] = useState<string>();
	const [incidentContext, setIncidentContext] = useState<{
		token?: string;
		report?: IncidentDiscovery;
	}>({});
	const plannerEpochRef = useRef(0);
	const plannerEpoch = plannerEpochRef.current;
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	const [view, setView] = useState<DestinationView>();
	const [accessReport, setAccessReport] = useState<AccessDiscoveryReport>();
	const showPlanner = !route && !isSubmitting && !geometryBlocked && !geometry.coordinates.length;
	const [revision, bump] = useState(0);
	const assessment = useRouteTerrain(
		geometryBlocked ? CREATE_TREKKING_ROUTE_DEFAULT_VALUES.geometry : geometry,
		duration
	);
	const [manualDuration, setManualDuration] = useState(Boolean(route));
	const suggestion = useRef<{
		key: string;
		minutes: number;
		incidents?: DestinationView["spatialIncidents"];
	}>();
	const geometryKey = JSON.stringify(geometry.coordinates);
	const isIncidentContextCurrent = useCallback(
		(corridor: boolean) =>
			mounted.current &&
			plannerEpoch === plannerEpochRef.current &&
			(!corridor || suggestion.current?.key === JSON.stringify(getValues("geometry").coordinates)),
		[getValues, plannerEpoch]
	);
	const activeSuggestion = suggestion.current?.key === geometryKey ? suggestion.current : undefined;
	const discoveryIncidents = useMemo(() => {
		if (!activeSuggestion) return undefined;
		return [
			...new Map(
				[
					...(activeSuggestion.incidents ?? []),
					...(incidentContext.report?.spatialIncidents ?? []),
				].map((incident) => [incident.id, incident])
			).values(),
		];
	}, [activeSuggestion, incidentContext.report?.spatialIncidents]);
	const submittedGeometry = useRef<string>();
	const original = activeSuggestion?.minutes;
	const showReferences = original !== undefined || view?.referencesSelected === true;
	// The suggestion and any subsequent terrain result belong to exactly this geometry.
	// A partial distance-only lookup must never replace an accepted route duration.
	const serverMinimum =
		submittedGeometry.current === geometryKey ? (error?.minimumMinutes ?? 0) : 0;
	const minimumMinutes = Math.max(
		assessment.data
			? assessment.estimatedMinutes
			: (activeSuggestion?.minutes ?? assessment.estimatedMinutes),
		activeSuggestion?.minutes ?? 0,
		serverMinimum
	);
	const estimate = assessment.valid && !geometryBlocked ? minimumMinutes : undefined;
	const waitingForDuration = !manualDuration && !activeSuggestion && assessment.loading;
	useEffect(() => {
		if (manualDuration || geometryBlocked || isSubmitting || waitingForDuration) return;
		if (estimate === undefined && geometry.coordinates.length >= 2) return;
		const next = estimate === undefined ? "" : String(estimate);
		if (getValues("expectedDurationMinutes") !== next)
			setValue("expectedDurationMinutes", next, { shouldValidate: Boolean(next) });
	}, [
		estimate,
		geometry.coordinates.length,
		manualDuration,
		geometryBlocked,
		isSubmitting,
		waitingForDuration,
		getValues,
		setValue,
	]);
	const lastIntent = useRef<RouteSaveIntent>(ROUTE_SAVE_INTENTS.SAVE);
	const serverDurationError =
		!geometryBlocked &&
		error?.minimumMinutes &&
		submittedGeometry.current === geometryKey &&
		Number(duration) > 0 &&
		Number(duration) < error.minimumMinutes;
	const durationWarning =
		assessment.valid && Number(duration) > 0 && Number(duration) < minimumMinutes;

	return (
		<form
			className="grid min-w-0 grid-cols-1 gap-5"
			onSubmit={handleSubmit(async (values, event) => {
				if (
					isSubmitting ||
					blockedRef.current ||
					waitingForDuration ||
					JSON.stringify(values.geometry.coordinates) !==
						JSON.stringify(getValues("geometry").coordinates)
				)
					return;
				if (Number(values.expectedDurationMinutes) < minimumMinutes || serverDurationError) {
					setFocus("expectedDurationMinutes");
					return;
				}
				submittedGeometry.current = JSON.stringify(values.geometry.coordinates);
				const submitter = (event?.nativeEvent as SubmitEvent | undefined)?.submitter;
				lastIntent.current =
					submitter instanceof HTMLButtonElement && submitter.value === ROUTE_SAVE_INTENTS.SUBMIT
						? ROUTE_SAVE_INTENTS.SUBMIT
						: ROUTE_SAVE_INTENTS.SAVE;
				if (accessReport?.accessReviewToken && lastIntent.current === ROUTE_SAVE_INTENTS.SUBMIT)
					return;
				const action =
					lastIntent.current === ROUTE_SAVE_INTENTS.SUBMIT ? onSubmitForApproval : onSubmit;
				await action?.({
					...toCreateTrekkingRouteInput(values),
					...(incidentContext.token ? { incidentSelectionToken: incidentContext.token } : {}),
					...(accessReport?.accessReviewToken
						? { accessReviewToken: accessReport.accessReviewToken }
						: {}),
					...(source && !route ? { sourceRouteId: source } : {}),
					...(drawingRef.current ? { drawing: drawingRef.current } : {}),
				});
			})}
		>
			{showPlanner && (
				<RoutePlanner
					onView={setView}
					onAccessContext={setAccessReport}
					accessReport={accessReport}
					isIncidentContextCurrent={isIncidentContextCurrent}
					onIncidentContext={(token, report) => {
						if (mounted.current && plannerEpoch === plannerEpochRef.current)
							setIncidentContext({ token, report });
					}}
					onUse={(item) => {
						if (blockedRef.current || getValues("geometry").coordinates.length) return;
						setSource(
							item.source === "MAPTILER" || item.source === "OSM" || item.source === "SURVEY"
								? undefined
								: item.id
						);
						drawingRef.current = item.drawing ?? undefined;
						if (!getValues("name")) setValue("name", item.name);
						const calculated = item.estimatedDurationMinutes ?? item.expectedDurationMinutes;
						const savedOverride =
							item.source === "CTMS" && item.expectedDurationMinutes !== calculated;
						suggestion.current = {
							key: JSON.stringify(item.geometry.coordinates),
							minutes: calculated,
							incidents: item.spatialIncidents,
						};
						setManualDuration(savedOverride);
						setValue(
							"expectedDurationMinutes",
							String(savedOverride ? item.expectedDurationMinutes : calculated),
							{
								shouldValidate: true,
							}
						);
						if (item.source !== "MAPTILER" && item.source !== "OSM" && item.source !== "SURVEY")
							setValue("difficulty", item.difficulty);
						setValue("geometry", structuredClone(item.geometry), {
							shouldDirty: true,
							shouldValidate: true,
						});
						setView(undefined);
						bump((v) => v + 1);
					}}
				/>
			)}
			{!showPlanner && accessReport && <AccessDiscoveryNotice report={accessReport} />}
			{source && !route && geometry.coordinates.length > 0 && (
				<p className="text-sm text-emerald-900">
					Bạn đang chỉnh sửa bản sao. Tuyến gốc vẫn được giữ nguyên.
				</p>
			)}
			<div
				className={
					incidentContext.report && showReferences
						? "grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,26%)]"
						: "min-w-0"
				}
			>
				<div className="min-w-0">
					<Controller
						name="geometry"
						control={control}
						render={({ field }) => (
							<RouteGeometryEditor
								destination={geometry.coordinates.length ? undefined : view}
								discoveryIncidents={discoveryIncidents}
								mappedRestrictions={accessReport?.mappedRestrictions}
								revision={revision}
								routeId={route?.id}
								value={field.value}
								initialDrawing={drawingRef.current}
								disabled={isSubmitting}
								onChange={(next, drawing) => {
									const changed =
										JSON.stringify(next.coordinates) !==
										JSON.stringify(getValues("geometry").coordinates);
									if (!next.coordinates.length) {
										setSource(undefined);
										if (getValues("geometry").coordinates.length) {
											plannerEpochRef.current++;
											setIncidentContext({});
											setAccessReport(undefined);
											setManualDuration(false);
											setValue("expectedDurationMinutes", "");
										}
									}
									setView(undefined);
									if (changed) {
										suggestion.current = undefined;
										if (next.coordinates.length)
											setAccessReport((report) =>
												report?.mappedRestrictions.length
													? { ...report, mappedRestrictions: [] }
													: report
											);
									}
									drawingRef.current = drawing;
									field.onChange(next);
								}}
								onBlockedChange={(blocked) => {
									blockedRef.current = blocked;
									setGeometryBlocked(blocked);
								}}
							/>
						)}
					/>
				</div>
				{incidentContext.report && showReferences && (
					<IncidentNotices result={incidentContext.report} compact />
				)}
			</div>
			{errors.geometry && (
				<p role="alert" className="text-sm font-bold text-red-600">
					{errors.geometry.message ?? "Tuyến đường chưa hợp lệ."}
				</p>
			)}

			<section className="min-w-0 rounded-2xl border border-[#e0ebe0] bg-white p-5 shadow-sm">
				<h2 className="font-extrabold text-[#10221b]">Thông tin tuyến đường</h2>
				<div className="mt-4 grid gap-4 sm:grid-cols-3">
					<label className="text-sm font-bold text-[#34483b]">
						Tên tuyến
						<input
							aria-label="Tên tuyến"
							disabled={isSubmitting}
							maxLength={150}
							className={inputClass}
							{...register("name")}
						/>
						{errors.name && (
							<span className="mt-1 block text-xs text-red-600">{errors.name.message}</span>
						)}
					</label>
					<label className="text-sm font-bold text-[#34483b]">
						Độ khó
						<select
							aria-label="Độ khó"
							disabled={isSubmitting}
							className={inputClass}
							{...register("difficulty")}
						>
							<option value="easy">Dễ</option>
							<option value="moderate">Trung bình</option>
							<option value="hard">Khó</option>
							<option value="expert">Chuyên gia</option>
						</select>
					</label>
					<label className="text-sm font-bold text-[#34483b]">
						Thời lượng dự kiến (phút)
						<input
							aria-label="Thời lượng dự kiến (phút)"
							aria-invalid={
								Boolean(errors.expectedDurationMinutes) ||
								durationWarning ||
								Boolean(serverDurationError)
							}
							inputMode="numeric"
							disabled={isSubmitting}
							className={inputClass}
							{...register("expectedDurationMinutes", { onChange: () => setManualDuration(true) })}
						/>
						{errors.expectedDurationMinutes && (
							<span className="mt-1 block text-xs text-red-600">
								{errors.expectedDurationMinutes.message}
							</span>
						)}
						{!errors.expectedDurationMinutes &&
							(durationWarning || Boolean(serverDurationError)) && (
								<span role="alert" className="mt-1 block text-xs font-normal text-red-600">
									Thời lượng di chuyển dự kiến tối thiểu {minimumMinutes} phút.
								</span>
							)}
						{waitingForDuration && (
							<span className="mt-1 block text-xs text-[#34483b]">
								Đang tính thời lượng theo tuyến đường mới…
							</span>
						)}
					</label>
					<label className="text-sm font-bold text-[#34483b] sm:col-span-3">
						Mô tả
						<textarea
							aria-label="Mô tả"
							disabled={isSubmitting}
							rows={3}
							className={inputClass}
							{...register("description")}
						/>
						{errors.description && (
							<span className="mt-1 block text-xs text-red-600">{errors.description.message}</span>
						)}
					</label>
				</div>
			</section>

			{error && !error.minimumMinutes && (
				<div
					role="alert"
					className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
				>
					<div className="flex gap-2">
						<AlertCircle className="size-5 shrink-0" />
						<span>{error.message}</span>
					</div>
					{error.canRetry && (
						<button
							type="submit"
							name="routeAction"
							value={lastIntent.current}
							disabled={isSubmitting || geometryBlocked}
							className="mt-3 rounded-lg border border-red-300 px-3 py-2 font-bold"
						>
							<RefreshCw className="mr-1 inline size-4" />
							Thử lại
						</button>
					)}
				</div>
			)}
			<div className="col-span-full">
				{accessReport?.accessReviewToken && (
					<p className="mb-3 text-sm text-amber-900">
						Bạn có thể lưu nháp. Cần xác minh vị trí áp dụng của cảnh báo trước khi gửi duyệt.
					</p>
				)}
				<RouteFormActions
					isEditing={Boolean(route)}
					isSubmitting={isSubmitting}
					geometryBlocked={geometryBlocked || waitingForDuration}
					isSendingForApproval={isSendingForApproval}
					canSubmitForApproval={Boolean(onSubmitForApproval)}
					approvalBlocked={Boolean(accessReport?.accessReviewToken)}
				/>
			</div>
			{onCancel && (
				<button
					type="button"
					disabled={isSubmitting}
					onClick={onCancel}
					className="rounded-xl border px-5 py-3 font-bold"
				>
					Hủy chỉnh sửa
				</button>
			)}
		</form>
	);
}
