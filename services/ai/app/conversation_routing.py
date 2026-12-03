"""Local semantic scoring for online chat routing. Never sends text to a provider."""

import math
import unicodedata


ROUTE_REFERENCES = {
    "GENERAL": (
        "Trò chuyện thân mật, chào hỏi, gọi bạn, cảm ơn hoặc tạm biệt.",
        "Chia sẻ cảm xúc và tâm trạng, cần ai đó lắng nghe và trò chuyện.",
        "Tìm hiểu tên, vai trò và khả năng của trợ lý trong ứng dụng.",
        "Nói chuyện nhẹ nhàng, hỏi thăm, giới thiệu bản thân và động viên.",
        "Casual chat, greetings, small talk, gratitude or introduction.",
        "Sharing how I feel or asking about the assistant and what it can do.",
        "Hi there! Hello, nice to see you.",
        "Xin chào bạn! Có ai ở đó không?",
        "Mình cảm thấy cô đơn, buồn chán và muốn tâm sự với bạn.",
        "Hôm nay mình gặp chuyện không vui, có thể ngồi nghe mình kể không?",
        "Cậu tên gì vậy, có thể hỗ trợ mình những việc nào?",
        "I'm feeling low today and would appreciate someone to listen.",
        "I had some good news today and just wanted to tell someone.",
        "Mình vẫn thấy ổn, mọi chuyện vẫn như mọi ngày thôi.",
        "Trả lời câu hỏi thăm với tâm trạng trung tính hoặc nói rằng không có gì đặc biệt.",
        "I'm doing okay, nothing out of the ordinary today.",
        "Can we talk about something else for a bit?",
        "Mình muốn đổi sang chuyện khác, mình nói chủ đề mới nhé.",
    ),
    "SURVIVAL": (
        "Hướng dẫn thực tế về cắm trại, leo núi, trekking và chuẩn bị đồ đi rừng.",
        "Sơ cứu, triệu chứng cơ thể, chấn thương, sốc nhiệt, khát, đói hoặc mất nước.",
        "An toàn ngoài trời, xử lý nguy hiểm, lạc đường, nước, thức ăn và thời tiết.",
        "Practical advice for hiking, wilderness survival, first aid, and outdoor hazards.",
        "Symptoms, medication, treatment, food and water safety, injuries and rescue.",
        "Bị thương hay không tìm được đường về trong lúc leo núi, cần hướng dẫn xử lý.",
        "Is it safe to eat berries I found outside or drink from a stream?",
    ),
    "MOOD": (
        "Cảm thấy buồn.",
        "Mình thấy hụt hẫng.",
        "Thấy cô đơn quá.",
    ),
    "PHYSICAL_SYMPTOMS": (
        "Cảm giác buồn nôn và muốn ói.",
        "Người thấy buồn ngủ.",
        "Đau đầu và choáng váng.",
        "Mệt lả hoặc kiệt sức.",
    ),
}


def reference_texts(texts):
    folded = (
        "".join(ch for ch in unicodedata.normalize("NFD", text) if not unicodedata.combining(ch))
        .replace("đ", "d").replace("Đ", "D")
        for text in texts
    )
    return tuple(dict.fromkeys((*texts, *folded)))


def choose_route(current, contextual, references, short_general_reply=False):
    def score(vector, label):
        return max(
            math.fsum(x * y for x, y in zip(vector, ref, strict=True))
            for ref in references[label]
        )

    def scores(vector):
        return {label: score(vector, label) for label in ("GENERAL", "SURVIVAL")}

    standalone = scores(current)
    combined = scores(contextual) if contextual is not None else standalone
    general, survival = standalone["GENERAL"], standalone["SURVIVAL"]
    if general >= 0.86 and survival >= 0.86 and abs(general - survival) <= 0.017:
        return "MIXED"
    if survival >= 0.82 and survival - general >= 0.012:
        return "SURVIVAL"
    if general >= 0.86 and general - survival >= 0.04:
        return "GENERAL"
    if contextual is not None and combined["SURVIVAL"] - combined["GENERAL"] >= 0.012:
        return "SURVIVAL"
    if general >= 0.82 and general - survival >= 0.014 and combined["GENERAL"] > combined["SURVIVAL"]:
        return "GENERAL"
    if contextual is not None and combined["GENERAL"] >= 0.86 and combined["GENERAL"] - combined["SURVIVAL"] >= 0.025:
        return "GENERAL"
    if (
        short_general_reply and contextual is not None and general >= 0.82
        and general >= survival - 0.008 and combined["GENERAL"] >= 0.86
        and combined["GENERAL"] - combined["SURVIVAL"] >= 0.008
    ):
        return "GENERAL"
    if contextual is None:
        # Short disclosures can be closer to mood examples than to the broader
        # conversation references. Require separation from physical symptoms.
        mood = score(current, "MOOD")
        competing = max(survival, score(current, "PHYSICAL_SYMPTOMS"))
        if mood >= 0.87 and mood - competing >= 0.022:
            return "GENERAL"
    return "UNCERTAIN"
