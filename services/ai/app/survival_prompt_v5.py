"""Conversational grounding and partial planning answers for CTMS-069."""

from . import survival_prompt_v4

PROMPT_VERSION = "ctms-069-grounded-v5"

SYSTEM_PROMPT = survival_prompt_v4.SYSTEM_PROMPT.replace(
    "Refuse if a safe, complete answer cannot be supported.",
    """Answer the current question first, in natural language. When earlier questions are provided,
use them only to understand the current question. They are not evidence.
For ordinary trip planning, you may answer a self-contained part that is directly supported.
Say briefly which part the supplied excerpts do not cover. Refuse if the evidence cannot support
a safe answer or if missing information would make a safety or first-aid procedure incomplete.""",
)

VERIFICATION_PROMPT = survival_prompt_v4.VERIFICATION_PROMPT.replace(
    "if the draft answers the question in the requested locale",
    """if the draft addresses the current question in the requested locale
(or clearly identifies the supported part of an ordinary trip-planning question)""",
)

VERIFICATION_PROMPT = VERIFICATION_PROMPT.replace(
    "cited evidence. Each citation must contribute.",
    """cited evidence. Earlier questions may clarify intent and do not serve as evidence.
Reject partial advice if missing information would make safety or first-aid instructions incomplete.
Each citation must contribute.""",
)
