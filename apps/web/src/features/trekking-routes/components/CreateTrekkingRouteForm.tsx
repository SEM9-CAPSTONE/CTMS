import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { RouteDurationAdvice } from "../../route-safety/components/RouteDurationAdvice";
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
	const [revision, bump] = useState(0);
	const assessment = useRouteTerrain(
		geometryBlocked ? CREATE_TREKKING_ROUTE_DEFAULT_VALUES.geometry : geometry,
		duration
	);
	const [manualDuration, setManualDuration] = useState(Boolean(route));
	const suggestion = useRef<{ key: string; minutes: number }>();
	const geometryKey = JSON.stringify(geometry);
	const original = suggestion.current?.key === geometryKey ? suggestion.current.minutes : undefined;
	const terrain = assessment.data?.status === "READY" ? assessment.data : undefined;
	const estimate =
		assessment.valid && !geometryBlocked
			? Math.max(
					assessment.minimumMinutes,
					terrain?.estimatedMinutes ?? original ?? assessment.estimatedMinutes
				)
			: undefined;
	useEffect(() => {
		if (manualDuration || geometryBlocked || isSubmitting) return;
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
		getValues,
		setValue,
	]);
	const submittedGeometry = useRef<string>();
	const lastIntent = useRef<RouteSaveIntent>(ROUTE_SAVE_INTENTS.SAVE);
	const serverDurationError =
		!geometryBlocked &&
		error?.minimumMinutes &&
		submittedGeometry.current === JSON.stringify(geometry) &&
		Number(duration) > 0 &&
		Number(duration) < error.minimumMinutes;
	const minimumMinutes =
		serverDurationError && error?.minimumMinutes ? error.minimumMinutes : assessment.minimumMinutes;

	return (
		<form
			className="grid min-w-0 grid-cols-1 gap-5"
			onSubmit={handleSubmit(async (values, event) => {
				if (
					isSubmitting ||
					blockedRef.current ||
					JSON.stringify(values.geometry.coordinates) !==
						JSON.stringify(getValues("geometry").coordinates)
				)
					return;
				if (assessment.warning || serverDurationError) {
					setFocus("expectedDurationMinutes");
					return;
				}
				submittedGeometry.current = JSON.stringify(values.geometry);
				const submitter = (event?.nativeEvent as SubmitEvent | undefined)?.submitter;
				lastIntent.current =
					submitter instanceof HTMLButtonElement && submitter.value === ROUTE_SAVE_INTENTS.SUBMIT
						? ROUTE_SAVE_INTENTS.SUBMIT
						: ROUTE_SAVE_INTENTS.SAVE;
				const action =
					lastIntent.current === ROUTE_SAVE_INTENTS.SUBMIT ? onSubmitForApproval : onSubmit;
				await action?.({
					...toCreateTrekkingRouteInput(values),
					...(incidentContext.token ? { incidentSelectionToken: incidentContext.token } : {}),
					...(source && !route ? { sourceRouteId: source } : {}),
					...(drawingRef.current ? { drawing: drawingRef.current } : {}),
				});
			})}
		>
			{!route && !isSubmitting && !geometryBlocked && !geometry.coordinates.length && (
				<RoutePlanner
					onView={setView}
					isIncidentContextCurrent={(corridor) =>
						mounted.current &&
						plannerEpoch === plannerEpochRef.current &&
						(!corridor || suggestion.current?.key === JSON.stringify(getValues("geometry")))
					}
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
						suggestion.current = {
							key: JSON.stringify(item.geometry),
							minutes: item.expectedDurationMinutes,
						};
						if (!manualDuration)
							setValue("expectedDurationMinutes", String(item.expectedDurationMinutes));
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
			{geometry.coordinates.length > 0 && incidentContext.report && (
				<IncidentNotices
					result={
						original !== undefined
							? incidentContext.report
							: { ...incidentContext.report, spatialIncidents: undefined }
					}
				/>
			)}
			{source && !route && geometry.coordinates.length > 0 && (
				<p className="text-sm text-emerald-900">
					Bạn đang chỉnh sửa bản sao. Tuyến gốc vẫn được giữ nguyên.
				</p>
			)}
			<div className="min-w-0">
				<Controller
					name="geometry"
					control={control}
					render={({ field }) => (
						<RouteGeometryEditor
							destination={geometry.coordinates.length ? undefined : view}
							discoveryIncidents={
								original !== undefined
									? incidentContext.report?.spatialIncidents?.filter(
											(i) => i.effect === "UNVERIFIED"
										)
									: undefined
							}
							revision={revision}
							routeId={route?.id}
							value={field.value}
							initialDrawing={drawingRef.current}
							disabled={isSubmitting}
							onChange={(next, drawing) => {
								if (!next.coordinates.length) {
									setSource(undefined);
									if (getValues("geometry").coordinates.length) {
										plannerEpochRef.current++;
										setIncidentContext({});
									}
								}
								setView(undefined);
								suggestion.current = undefined;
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
								assessment.warning ||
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
						{!errors.expectedDurationMinutes && (
							<RouteDurationAdvice
								invalid={assessment.warning || Boolean(serverDurationError)}
								minimumMinutes={minimumMinutes}
							/>
						)}
						{manualDuration && estimate !== undefined && (
							<button
								type="button"
								disabled={isSubmitting}
								onClick={() => setManualDuration(false)}
								className="mt-1 block text-xs font-bold text-[#164027] underline"
							>
								Dùng thời lượng tự tính
							</button>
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
				<RouteFormActions
					isEditing={Boolean(route)}
					isSubmitting={isSubmitting}
					geometryBlocked={geometryBlocked}
					isSendingForApproval={isSendingForApproval}
					canSubmitForApproval={Boolean(onSubmitForApproval)}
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
