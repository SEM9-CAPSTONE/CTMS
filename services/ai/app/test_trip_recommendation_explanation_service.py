import json
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.review_analysis_service import InvalidReviewOutput
from app.trip_recommendation_explanation_service import (
    TripRecommendationExplanationRequest,
    TripRecommendationExplanationService,
)


def _sample_payload() -> dict:
    return {
        "model": "gemini-3.1-flash-lite",
        "trip": {
            "title": "Cắm trại đón bình minh trên sườn Bà Nà",
            "description": "Cắm trại qua đêm giữa rừng thông sườn Bà Nà, săn mây và đón bình minh.",
            "tripType": "overnight",
            "durationNights": 1,
            "difficulty": "Trung bình",
            "regionLabel": "Bà Nà – Hòa Vang",
            "pricePerPerson": 1350000,
            "routeLengthKm": 11.0,
            "routeDurationMinutes": 280,
            "daysUntilStart": 12,
        },
        "profile": {
            "fitnessLevel": "Trung bình",
            "comfortableDistanceKm": 8.0,
            "comfortableWalkingMinutes": 180,
            "hasActivityNotes": False,
            "hasMedicalConditions": True,
            "experienceYears": 3,
            "preferredTripTypes": ["Qua đêm"],
            "preferredDifficulties": ["Trung bình"],
            "preferredRegions": ["Bà Nà – Hòa Vang"],
            "budgetLabel": "500.000 đ – 2.500.000 đ",
            "historyBookingCount": 2,
        },
        "healthAssessment": {
            "status": "needs_review",
            "comparisons": [
                {
                    "label": "Thể lực và độ khó",
                    "profileValue": "Trung bình",
                    "tripValue": "Trung bình",
                    "result": "match",
                },
                {
                    "label": "Bệnh nền",
                    "profileValue": "Có khai báo trong hồ sơ sức khỏe",
                    "tripValue": "Cần xác nhận thêm",
                    "result": "caution",
                },
            ],
        },
    }


def _fake_client(content: str) -> SimpleNamespace:
    def create(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=content, refusal=None))]
        )

    return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))


def test_rejects_pii_and_raw_medical_fields_in_profile_context():
    for forbidden_key, forbidden_value in [
        ("fullName", "Nguyễn Văn An"),
        ("dateOfBirth", "1998-10-20"),
        ("medicalConditions", [{"name": "Hen suyễn nhẹ", "medication": "Ventolin"}]),
        ("activityNotes", "Đau khớp gối khi xuống dốc"),
        ("allergies", [{"name": "Đậu phộng", "severity": "HIGH"}]),
        ("bloodType", "O+"),
        ("emergencyNotes", "Cần mang EpiPen"),
    ]:
        payload = _sample_payload()
        payload["profile"][forbidden_key] = forbidden_value
        with pytest.raises(ValidationError):
            TripRecommendationExplanationRequest.model_validate(payload)


def test_parses_valid_gemini_explanation_json():
    body = json.dumps(
        {
            "insight": "Chuyến qua đêm Bà Nà dài 11 km chia 2 ngày nên nhịp đi vừa sức với mức 8 km/ngày của bạn và khớp sở thích cắm trại.",
            "preparationTips": [
                "Mang theo thuốc Ventolin ở ngăn balo dễ lấy và báo trước với chủ chuyến.",
                "Chuẩn bị áo giữ ấm nhẹ cho buổi sớm đón bình minh trên sườn Bà Nà.",
            ],
            "cautionNote": "Vì hồ sơ có khai báo hen suyễn nhẹ, bạn nên trao đổi với bác sĩ trước khi khởi hành.",
        },
        ensure_ascii=False,
    )
    service = TripRecommendationExplanationService(_fake_client(body))
    result = service.explain(TripRecommendationExplanationRequest.model_validate(_sample_payload()))
    assert "Bà Nà" in result.insight
    assert len(result.preparationTips) == 2
    assert result.cautionNote is not None


def test_raises_invalid_output_on_malformed_json():
    service = TripRecommendationExplanationService(_fake_client("not json"))
    with pytest.raises(InvalidReviewOutput):
        service.explain(TripRecommendationExplanationRequest.model_validate(_sample_payload()))
