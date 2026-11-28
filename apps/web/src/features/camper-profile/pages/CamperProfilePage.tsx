import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BEFORE_NAVIGATE, type BeforeNavigateDetail } from "../../../core/navigation-guard";
import { Collapse } from "../../../shared/components/Collapse";
import { ConfirmModal } from "../../../shared/components/ConfirmModal";
import { BankAccountList } from "../../bank-accounts";
import { HealthProfileContainer } from "../../health-profile/routes";
import { AvatarProfileCard } from "../components/AvatarProfileCard";
import { CamperHeader } from "../components/CamperHeader";
import { CamperSidebar } from "../components/CamperSidebar";
import { EmergencyContactsForm } from "../components/EmergencyContactsForm";
import { ExperienceSkillsForm } from "../components/ExperienceSkillsForm";
import { PersonalProfileForm } from "../components/PersonalProfileForm";
import { ProfileCompletionCard } from "../components/ProfileCompletionCard";
import { SettingsSubNav } from "../components/SettingsSubNav";
import { UnsavedChangesBar } from "../components/UnsavedChangesBar";
import { SettingsTabEnum } from "../enums/settings-tab.enum";
import { useCamperProfile } from "../hooks/useCamperProfile";
import type { CamperProfileData } from "../types";

interface CamperProfilePageProps {
	onBackHome?: () => void;
	onNavigateDashboard?: () => void;
	onNavigateToTrips?: () => void;
	onNavigateToBookings?: () => void;
	onLogout?: (allDevices: boolean) => Promise<void>;
}

export function CamperProfilePage({
	onBackHome,
	onNavigateDashboard,
	onNavigateToTrips,
	onNavigateToBookings,
	onLogout,
}: CamperProfilePageProps) {
	const [activeTab, setActiveTab] = useState<SettingsTabEnum>(() => {
		const params = new URLSearchParams(window.location.search);
		const tabParam = params.get("tab");
		if (tabParam === SettingsTabEnum.HEALTH_FITNESS) return SettingsTabEnum.HEALTH_FITNESS;
		if (
			tabParam === "bank_accounts" ||
			tabParam === "bank-accounts" ||
			tabParam === SettingsTabEnum.BANK_ACCOUNTS
		) {
			return SettingsTabEnum.BANK_ACCOUNTS;
		}
		return SettingsTabEnum.PERSONAL_PROFILE;
	});
	const [activeNav, setActiveNav] = useState<string>("profile");
	const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
	const [isHealthDirty, setIsHealthDirty] = useState(false);
	const [pendingLeave, setPendingLeave] = useState<{
		proceed: () => void;
		fromBrowserBack?: boolean;
	} | null>(null);
	const bypassNavigationGuardRef = useRef(false);
	const historyGuardPushedRef = useRef(false);

	const {
		profile,
		isLoading,
		isSaving,
		isProfileEditable,
		saveSuccessMessage,
		errorMessage,
		form,
		isFormDirty,
		handleResetForm,
		handleAvatarChange,
		handleSubmit,
	} = useCamperProfile();
	const isEditingDisabled = isSaving || !isProfileEditable;
	const hasUnsavedChanges = (isFormDirty && isProfileEditable) || isHealthDirty;

	useEffect(() => {
		if (!hasUnsavedChanges) {
			historyGuardPushedRef.current = false;
			return;
		}
		const currentUrl = window.location.href;
		if (!historyGuardPushedRef.current) {
			window.history.pushState({ ctmsUnsavedGuard: true }, "", currentUrl);
			historyGuardPushedRef.current = true;
		}

		const handlePopState = (event: PopStateEvent) => {
			if (bypassNavigationGuardRef.current) return;
			event.stopImmediatePropagation();
			historyGuardPushedRef.current = false;
			if (window.location.href !== currentUrl) {
				window.history.replaceState(null, "", currentUrl);
			}
			setPendingLeave({
				fromBrowserBack: true,
				proceed: () => window.history.back(),
			});
		};

		const handleBeforeNavigate = (event: Event) => {
			if (bypassNavigationGuardRef.current) return;
			event.preventDefault();
			const detail = (event as CustomEvent<BeforeNavigateDetail>).detail;
			setPendingLeave({
				proceed: detail.proceed,
			});
		};

		window.addEventListener("popstate", handlePopState, true);
		window.addEventListener(BEFORE_NAVIGATE, handleBeforeNavigate);
		return () => {
			window.removeEventListener("popstate", handlePopState, true);
			window.removeEventListener(BEFORE_NAVIGATE, handleBeforeNavigate);
		};
	}, [hasUnsavedChanges]);

	const confirmLeaveIfDirty = useCallback(
		(proceed: () => void) => {
			if (hasUnsavedChanges) {
				setPendingLeave({ proceed });
				return;
			}
			proceed();
		},
		[hasUnsavedChanges]
	);

	const handleCancelLeave = useCallback(() => {
		if (pendingLeave?.fromBrowserBack && !historyGuardPushedRef.current) {
			window.history.pushState({ ctmsUnsavedGuard: true }, "", window.location.href);
			historyGuardPushedRef.current = true;
		}
		setPendingLeave(null);
	}, [pendingLeave]);

	const handleConfirmLeave = useCallback(() => {
		const pending = pendingLeave;
		setPendingLeave(null);
		historyGuardPushedRef.current = false;
		if (isFormDirty) {
			handleResetForm();
		}
		setIsHealthDirty(false);
		if (!pending) return;
		bypassNavigationGuardRef.current = true;
		try {
			pending.proceed();
		} finally {
			if (!pending.fromBrowserBack) {
				bypassNavigationGuardRef.current = false;
			}
		}
	}, [pendingLeave, isFormDirty, handleResetForm]);

	const handleSelectTab = useCallback(
		(tab: SettingsTabEnum) => {
			if (tab === activeTab) return;
			confirmLeaveIfDirty(() => setActiveTab(tab));
		},
		[activeTab, confirmLeaveIfDirty]
	);

	const watchedPhone = form.watch("phone");
	const watchedEmergencyContacts = form.watch("emergencyContacts");
	const watchedFullName = form.watch("fullName");
	const watchedDateOfBirth = form.watch("dateOfBirth");
	const watchedGender = form.watch("gender");
	const watchedAddress = form.watch("address");

	const activeEmergencyContacts = Array.isArray(watchedEmergencyContacts)
		? watchedEmergencyContacts.map((c, idx) => ({
				id: c.id || `contact-${idx}`,
				name: c.name,
				relationship: c.relationship,
				phone: c.phone,
				email: c.email || null,
			}))
		: profile?.emergencyContacts || [];

	const activePhone = typeof watchedPhone === "string" ? watchedPhone : profile?.phone || "";

	const activeCompletionPercentage = (() => {
		if (!profile) return 0;
		const fullName = typeof watchedFullName === "string" ? watchedFullName : profile.fullName;
		const dob = typeof watchedDateOfBirth === "string" ? watchedDateOfBirth : profile.dateOfBirth;
		const gender = watchedGender ?? profile.gender;
		const addr = typeof watchedAddress === "string" ? watchedAddress : profile.address;

		const required = [
			Boolean(fullName?.trim()),
			Boolean(activePhone?.trim()),
			Boolean(dob?.trim()),
			Boolean(gender),
			Boolean(addr?.trim()),
			activeEmergencyContacts.length > 0,
		];
		return Math.round((required.filter(Boolean).length / required.length) * 100);
	})();

	const activeProfile: CamperProfileData | null = profile
		? {
				...profile,
				phone: activePhone,
				emergencyContacts: activeEmergencyContacts,
				emergencyContactAdded: activeEmergencyContacts.length > 0,
				completionPercentage: activeCompletionPercentage,
			}
		: null;

	if (isLoading) {
		return (
			<div className="flex h-screen w-full items-center justify-center bg-[#f4f7f2]">
				<div className="flex flex-col items-center gap-3">
					<div className="size-10 animate-spin rounded-full border-4 border-[#164027] border-t-transparent" />
					<p className="text-xs font-bold text-[#164027]">Đang tải hồ sơ Camper...</p>
				</div>
			</div>
		);
	}

	return (
		<div className="flex min-h-screen w-full bg-[#f4f7f2] font-sans antialiased text-[#10221b]">
			{/* Left Navigation Sidebar */}
			<div className="sticky top-0 z-30 h-dvh shrink-0 self-start">
				<Collapse
					isCollapsed={isSidebarCollapsed}
					onToggle={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
					widthClass="w-64"
				>
					<CamperSidebar
						profile={profile}
						activeNav={activeNav}
						onLogout={onLogout}
						onNavigate={(navKey) => {
							if (navKey === activeNav) return;
							const proceed = () => {
								if (navKey === "overview") {
									if (onNavigateDashboard) {
										onNavigateDashboard();
									} else {
										window.history.pushState({}, "", "/dashboard");
										window.dispatchEvent(new PopStateEvent("popstate"));
									}
									return;
								}
								if (navKey === "trips" || navKey === "explore") {
									if (onNavigateToTrips) {
										onNavigateToTrips();
									} else {
										window.history.pushState({}, "", "/trips");
										window.dispatchEvent(new PopStateEvent("popstate"));
									}
									return;
								}
								if (navKey === "bookings") {
									if (onNavigateToBookings) {
										onNavigateToBookings();
									} else {
										window.history.pushState({}, "", "/bookings");
										window.dispatchEvent(new PopStateEvent("popstate"));
									}
									return;
								}
								setActiveNav(navKey);
							};
							confirmLeaveIfDirty(proceed);
						}}
						className="h-full w-full overflow-y-auto"
					/>
				</Collapse>
			</div>

			{/* Main Content Area */}
			<div className="flex flex-1 flex-col min-w-0">
				{/* Top Header */}
				<CamperHeader
					profile={profile}
					onBackHome={onBackHome ? () => confirmLeaveIfDirty(onBackHome) : undefined}
				/>

				{/* Success Toast */}
				{saveSuccessMessage && (
					<div className="mx-8 mt-4 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-900 shadow-sm animate-in fade-in">
						<CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
						<span>{saveSuccessMessage}</span>
					</div>
				)}

				{errorMessage && (
					<div className="mx-8 mt-4 flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-900 shadow-sm">
						<AlertCircle size={16} className="shrink-0 text-red-600" />
						<span>{errorMessage}</span>
					</div>
				)}

				{/* Page Content Container */}
				<main className="flex-1 p-6 sm:p-8">
					<div className="mx-auto flex max-w-7xl flex-col gap-6">
						{/* User Avatar & Info Header Card */}
						{profile && <AvatarProfileCard profile={profile} onAvatarChange={handleAvatarChange} />}

						{/* Profile Completion & Safety Bar (Thanh dài dưới Avatar Card) */}
						{activeProfile && (
							<ProfileCompletionCard profile={activeProfile} onSelectTab={handleSelectTab} />
						)}

						{/* Main Settings Grid */}
						<div className="flex flex-col md:flex-row items-start gap-6">
							{/* Left Settings Sub-Nav */}
							<div className="flex w-full shrink-0 flex-col gap-4 md:sticky md:top-6 md:w-64">
								<SettingsSubNav activeTab={activeTab} onTabChange={handleSelectTab} />
							</div>

							{/* Center Main Form Panels (Expands across full remaining width) */}
							<div className="flex-1 flex flex-col gap-6 w-full min-w-0">
								{activeTab === SettingsTabEnum.PERSONAL_PROFILE && (
									<form onSubmit={handleSubmit} className="flex flex-col gap-6">
										<PersonalProfileForm form={form} isDisabled={isEditingDisabled} />
										<ExperienceSkillsForm form={form} />
									</form>
								)}

								{activeTab === SettingsTabEnum.EMERGENCY_INFO && (
									<form onSubmit={handleSubmit} className="flex flex-col gap-6">
										<EmergencyContactsForm
											form={form}
											isSaving={isSaving}
											isDisabled={isEditingDisabled}
										/>
									</form>
								)}

								{activeTab === SettingsTabEnum.HEALTH_FITNESS && (
									<HealthProfileContainer onDirtyChange={setIsHealthDirty} />
								)}

								{activeTab === SettingsTabEnum.BANK_ACCOUNTS && (
									<BankAccountList
										userFullName={profile?.fullName}
										title="Tài khoản ngân hàng của bạn"
										description=""
									/>
								)}

								{activeTab !== SettingsTabEnum.PERSONAL_PROFILE &&
									activeTab !== SettingsTabEnum.EMERGENCY_INFO &&
									activeTab !== SettingsTabEnum.HEALTH_FITNESS &&
									activeTab !== SettingsTabEnum.BANK_ACCOUNTS && (
										<div className="flex flex-col items-center justify-center rounded-2xl border border-[#e0ebe0] bg-white p-12 text-center shadow-sm">
											<div className="flex items-center justify-center rounded-2xl bg-[#eef7f0] p-2.5 mb-3">
												<img
													src="/ctms_logo.png"
													alt="DiTrek Logo"
													className="h-10 w-auto object-contain"
												/>
											</div>
											<h3 className="font-extrabold text-base text-[#164027]">
												Mục cài đặt đang phát triển
											</h3>
										</div>
									)}
							</div>
						</div>

						<UnsavedChangesBar
							isVisible={isFormDirty && isProfileEditable}
							isSaving={isSaving}
							onSave={handleSubmit}
							onReset={handleResetForm}
						/>
					</div>
				</main>
			</div>

			<ConfirmModal
				isOpen={pendingLeave !== null}
				onClose={handleCancelLeave}
				onConfirm={handleConfirmLeave}
				variant="warning"
				title="Bạn có thay đổi chưa lưu"
				description="Các chỉnh sửa trong hồ sơ của bạn chưa được lưu lại. Nếu rời đi ngay bây giờ, các thay đổi này sẽ bị mất."
				confirmText="Rời đi không lưu"
				cancelText="Ở lại tiếp tục sửa"
			/>
		</div>
	);
}
