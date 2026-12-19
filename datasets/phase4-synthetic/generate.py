#!/usr/bin/env python3
"""
Reproducible Phase 4 synthetic dataset generator for DocVerify AI Member 2.

All supplier names, registration numbers, bank identifiers, and policy numbers
are fictional. Generated files are evaluation fixtures only. This dataset does
not represent real documents and must not be used to claim forgery detection
or document authenticity.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

DATASET_VERSION = "1.0.0"
DEFAULT_SEED = 20261219
REFERENCE_DATE = "2026-12-19"
ROOT = Path(__file__).resolve().parent
DEFAULT_OUT = ROOT / "generated"

FIELD_KEYS = [
    "LEGAL_COMPANY_NAME",
    "TRADING_NAME",
    "REGISTRATION_NUMBER",
    "ISSUE_DATE",
    "EXPIRY_DATE",
    "BANK_ACCOUNT_HOLDER",
    "INSURANCE_COVERAGE_AMOUNT",
]

CHECKLIST = [
    {
        "checklistItemId": "chk-reg-attached",
        "title": "Business registration certificate attached",
        "documentTypeCode": "BUSINESS_REGISTRATION",
        "guidanceSource": {
            "title": "Supplier Onboarding Checklist Guidance",
            "version": "1.0",
            "pageNumber": 1,
        },
    },
    {
        "checklistItemId": "chk-name-match",
        "title": "Legal name matches registration document",
        "documentTypeCode": "BUSINESS_REGISTRATION",
        "guidanceSource": {
            "title": "Supplier Onboarding Checklist Guidance",
            "version": "1.0",
            "pageNumber": 1,
        },
    },
    {
        "checklistItemId": "chk-bank-attached",
        "title": "Bank confirmation letter attached",
        "documentTypeCode": "BANK_CONFIRMATION",
        "guidanceSource": {
            "title": "Supplier Onboarding Checklist Guidance",
            "version": "1.0",
            "pageNumber": 1,
        },
    },
    {
        "checklistItemId": "chk-bank-complete",
        "title": "Bank account details are complete",
        "documentTypeCode": "BANK_CONFIRMATION",
        "guidanceSource": {
            "title": "Supplier Onboarding Checklist Guidance",
            "version": "1.0",
            "pageNumber": 1,
        },
    },
    {
        "checklistItemId": "chk-ins-attached",
        "title": "Insurance certificate attached",
        "documentTypeCode": "INSURANCE_CERTIFICATE",
        "guidanceSource": {
            "title": "Supplier Onboarding Checklist Guidance",
            "version": "1.0",
            "pageNumber": 1,
        },
    },
    {
        "checklistItemId": "chk-ins-effective",
        "title": "Insurance cover is currently effective",
        "documentTypeCode": "INSURANCE_CERTIFICATE",
        "guidanceSource": {
            "title": "Supplier Onboarding Checklist Guidance",
            "version": "1.0",
            "pageNumber": 1,
        },
    },
]

FONT_CANDIDATES = [
    Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
    Path("/System/Library/Fonts/Supplemental/Courier New.ttf"),
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"),
    Path("/usr/share/fonts/truetype/freefont/FreeSans.ttf"),
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def find_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in FONT_CANDIDATES:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size=size)
    return ImageFont.load_default()


def missing_field() -> dict[str, Any]:
    return {
        "status": "MISSING",
        "value": None,
        "normalizedValue": None,
        "pageNumber": None,
        "evidenceExcerpt": None,
    }


def extracted_field(
    value: str,
    page: int,
    excerpt: str,
    normalized: str | None = None,
) -> dict[str, Any]:
    return {
        "status": "EXTRACTED",
        "value": value,
        "normalizedValue": normalized if normalized is not None else value,
        "pageNumber": page,
        "evidenceExcerpt": excerpt,
    }


def ambiguous_field(page: int, excerpt: str, reason: str, candidates: list[str]) -> dict[str, Any]:
    return {
        "status": "AMBIGUOUS",
        "value": None,
        "normalizedValue": None,
        "pageNumber": page,
        "evidenceExcerpt": excerpt,
        "ambiguityReason": reason,
        "candidates": candidates,
    }


def unreadable_field(page: int, excerpt: str) -> dict[str, Any]:
    return {
        "status": "UNREADABLE",
        "value": None,
        "normalizedValue": None,
        "pageNumber": page,
        "evidenceExcerpt": excerpt,
        "ambiguityReason": "Field label was found, but the extracted value is unreadable or redacted",
    }


def all_fields(**overrides: dict[str, Any]) -> dict[str, Any]:
    fields = {key: missing_field() for key in FIELD_KEYS}
    fields.update(overrides)
    return fields


def build_digital_pdf(pages_lines: list[list[str]]) -> bytes:
    objects: list[str] = []
    page_ids: list[int] = []
    objects.append("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj")
    objects.append("")
    objects.append("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj")

    next_id = 4
    for lines in pages_lines:
        page_id = next_id
        content_id = next_id + 1
        next_id += 2
        page_ids.append(page_id)
        commands = []
        for index, line in enumerate(lines):
            safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            y = 740 - index * 18
            commands.append(f"1 0 0 1 50 {y} Tm ({safe}) Tj")
        stream = "BT\n/F1 12 Tf\n" + "\n".join(commands) + "\nET\n"
        objects.append(
            f"{page_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>\nendobj"
        )
        objects.append(
            f"{content_id} 0 obj\n<< /Length {len(stream.encode('utf-8'))} >>\n"
            f"stream\n{stream}endstream\nendobj"
        )

    kids = " ".join(f"{page_id} 0 R" for page_id in page_ids)
    objects[1] = f"2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>\nendobj"

    pdf = "%PDF-1.4\n"
    offsets = [0]
    for obj in objects:
        offsets.append(len(pdf.encode("utf-8")))
        pdf += obj + "\n"
    xref_offset = len(pdf.encode("utf-8"))
    pdf += f"xref\n0 {len(objects) + 1}\n"
    pdf += "0000000000 65535 f \n"
    for offset in offsets[1:]:
        pdf += f"{offset:010d} 00000 n \n"
    pdf += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n"
    )
    return pdf.encode("utf-8")


def render_image(lines: list[str], fmt: str) -> bytes:
    image = Image.new("RGB", (1400, 1800), "white")
    draw = ImageDraw.Draw(image)
    font = find_font(32)
    y = 60
    for line in lines:
        draw.text((60, y), line, fill="black", font=font)
        y += 48
    from io import BytesIO

    buffer = BytesIO()
    if fmt == "png":
        image.save(buffer, format="PNG", optimize=False)
    elif fmt == "jpg":
        image.save(buffer, format="JPEG", quality=92, optimize=False)
    else:
        raise ValueError(f"Unsupported image format: {fmt}")
    return buffer.getvalue()


@dataclass
class DocumentSpec:
    document_id: str
    filename: str
    mime_type: str
    selected_type: str
    expected_classification: str
    pages: list[list[str]]
    expected_fields: dict[str, Any]
    notes: str = ""


@dataclass
class PacketSpec:
    scenario_id: str
    category: str
    title: str
    description: str
    profile: dict[str, Any]
    documents: list[DocumentSpec]
    expected_verification: list[dict[str, Any]]
    expected_checklist: list[dict[str, Any]]
    expected_qa: list[dict[str, Any]]
    mutation: dict[str, Any] | None = None
    required_document_types: list[str] = field(
        default_factory=lambda: [
            "BUSINESS_REGISTRATION",
            "BANK_CONFIRMATION",
            "INSURANCE_CERTIFICATE",
        ]
    )


def write_document(path: Path, spec: DocumentSpec) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if spec.mime_type == "application/pdf":
        path.write_bytes(build_digital_pdf(spec.pages))
        return
    if spec.mime_type == "image/png":
        path.write_bytes(render_image(spec.pages[0], "png"))
        return
    if spec.mime_type == "image/jpeg":
        path.write_bytes(render_image(spec.pages[0], "jpg"))
        return
    raise ValueError(f"Unsupported MIME type: {spec.mime_type}")


def verification_finding(
    finding_id: str,
    status: str,
    explanation: str,
    citations: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "findingId": finding_id,
        "status": status,
        "origin": "DETERMINISTIC_RULE",
        "explanation": explanation,
        "citations": citations or [],
    }


def checklist_result(item_id: str, status: str, explanation: str) -> dict[str, Any]:
    item = next(entry for entry in CHECKLIST if entry["checklistItemId"] == item_id)
    return {
        "checklistItemId": item_id,
        "title": item["title"],
        "documentTypeCode": item["documentTypeCode"],
        "expectedStatus": status,
        "explanation": explanation,
        "guidanceSource": item["guidanceSource"],
    }


def qa_case(
    question: str,
    expected_status: str,
    acceptable_answer_contains: list[str],
    citations: list[dict[str, Any]],
    notes: str,
) -> dict[str, Any]:
    return {
        "question": question,
        "expectedStatus": expected_status,
        "acceptableAnswerContains": acceptable_answer_contains,
        "expectedCitations": citations,
        "notes": notes,
    }


def base_profile() -> dict[str, Any]:
    return {
        "companyName": "ABC Packaging Pvt Ltd",
        "legalName": "ABC Packaging Pvt Ltd",
        "tradingName": "ABC Packaging",
        "registrationNumber": "SYN-REG-ABC-2026-001",
        "contactPerson": "Synthetic Contact A",
        "contactEmail": "abc.packaging.synthetic@example.test",
    }


def valid_registration_pages(
    company: str = "ABC Packaging Pvt Ltd",
    registration: str = "SYN-REG-ABC-2026-001",
    issue: str = "2024-03-01",
    expiry: str = "2029-03-01",
) -> list[list[str]]:
    return [
        [
            "SYNTHETIC TEST DOCUMENT - NOT A REAL CERTIFICATE",
            "CERTIFICATE OF INCORPORATION",
            "BUSINESS REGISTRATION CERTIFICATE",
            f"Company Name: {company}",
            "Trading Name: ABC Packaging",
            "Registered Office: 42 Synthetic Industrial Road, Testville",
        ],
        [
            "SYNTHETIC TEST DOCUMENT - PAGE 2",
            f"Registration Number: {registration}",
            f"Issue Date: {issue}",
            f"Expiry Date: {expiry}",
            "Jurisdiction: Synthetic Registry",
        ],
    ]


def valid_bank_lines(holder: str = "ABC Packaging Pvt Ltd") -> list[str]:
    return [
        "SYNTHETIC TEST DOCUMENT - NOT A REAL BANK LETTER",
        "BANK ACCOUNT CONFIRMATION LETTER",
        "Bank Name: Northbridge Test Bank",
        f"Account Holder: {holder}",
        f"Company Name: {holder}",
        "Synthetic Account Identifier: SYN-ACCT-ABC-1001",
        "Issue Date: 2026-02-10",
    ]


def valid_insurance_lines(
    company: str = "ABC Packaging Pvt Ltd",
    expiry: str = "2027-12-31",
    issue: str = "2026-01-15",
    coverage: str = "USD 2,000,000",
) -> list[str]:
    return [
        "SYNTHETIC TEST DOCUMENT - NOT A REAL INSURANCE CERTIFICATE",
        "CERTIFICATE OF INSURANCE",
        "Commercial General Liability",
        f"Insured Company: {company}",
        "Policy Number: SYN-POL-ABC-7788",
        f"Coverage Amount: {coverage}",
        f"Effective Date: {issue}",
        f"Expiry Date: {expiry}",
        "Insurer: Harbourlight Test Insurance Ltd",
    ]


def valid_packet_documents() -> list[DocumentSpec]:
    return [
        DocumentSpec(
            document_id="doc-a01-reg",
            filename="business-registration.pdf",
            mime_type="application/pdf",
            selected_type="BUSINESS_REGISTRATION",
            expected_classification="BUSINESS_REGISTRATION",
            pages=valid_registration_pages(),
            expected_fields=all_fields(
                LEGAL_COMPANY_NAME=extracted_field(
                    "ABC Packaging Pvt Ltd", 1, "Company Name: ABC Packaging Pvt Ltd"
                ),
                TRADING_NAME=extracted_field("ABC Packaging", 1, "Trading Name: ABC Packaging"),
                REGISTRATION_NUMBER=extracted_field(
                    "SYN-REG-ABC-2026-001", 2, "Registration Number: SYN-REG-ABC-2026-001"
                ),
                ISSUE_DATE=extracted_field("2024-03-01", 2, "Issue Date: 2024-03-01", "2024-03-01"),
                EXPIRY_DATE=extracted_field("2029-03-01", 2, "Expiry Date: 2029-03-01", "2029-03-01"),
            ),
        ),
        DocumentSpec(
            document_id="doc-a01-bank",
            filename="bank-confirmation.png",
            mime_type="image/png",
            selected_type="BANK_CONFIRMATION",
            expected_classification="BANK_CONFIRMATION",
            pages=[valid_bank_lines()],
            expected_fields=all_fields(
                LEGAL_COMPANY_NAME=extracted_field(
                    "ABC Packaging Pvt Ltd", 1, "Company Name: ABC Packaging Pvt Ltd"
                ),
                BANK_ACCOUNT_HOLDER=extracted_field(
                    "ABC Packaging Pvt Ltd", 1, "Account Holder: ABC Packaging Pvt Ltd"
                ),
                ISSUE_DATE=extracted_field("2026-02-10", 1, "Issue Date: 2026-02-10", "2026-02-10"),
            ),
            notes="PNG image used to exercise OCR for a valid bank confirmation letter.",
        ),
        DocumentSpec(
            document_id="doc-a01-ins",
            filename="insurance-certificate.jpg",
            mime_type="image/jpeg",
            selected_type="INSURANCE_CERTIFICATE",
            expected_classification="INSURANCE_CERTIFICATE",
            pages=[valid_insurance_lines()],
            expected_fields=all_fields(
                LEGAL_COMPANY_NAME=extracted_field(
                    "ABC Packaging Pvt Ltd", 1, "Insured Company: ABC Packaging Pvt Ltd"
                ),
                ISSUE_DATE=extracted_field(
                    "2026-01-15", 1, "Effective Date: 2026-01-15", "2026-01-15"
                ),
                EXPIRY_DATE=extracted_field("2027-12-31", 1, "Expiry Date: 2027-12-31", "2027-12-31"),
                INSURANCE_COVERAGE_AMOUNT=extracted_field(
                    "USD 2,000,000",
                    1,
                    "Coverage Amount: USD 2,000,000",
                    "USD 2000000.00",
                ),
            ),
            notes="JPEG image used to exercise OCR for a valid insurance certificate.",
        ),
    ]


def valid_verification() -> list[dict[str, Any]]:
    return [
        verification_finding(
            "rule.required_documents",
            "PASS",
            "All three required synthetic document types are present.",
        ),
        verification_finding(
            "rule.document_type_match",
            "PASS",
            "Selected document types match the synthetic document content.",
        ),
        verification_finding(
            "rule.legal_name_consistency",
            "PASS",
            "Company names and bank account holder match ABC Packaging Pvt Ltd.",
            [{"documentId": "doc-a01-reg", "pageNumber": 1, "excerpt": "Company Name: ABC Packaging Pvt Ltd"}],
        ),
        verification_finding(
            "rule.registration_number_consistency",
            "PASS",
            "Registration number matches the synthetic supplier profile.",
            [
                {
                    "documentId": "doc-a01-reg",
                    "pageNumber": 2,
                    "excerpt": "Registration Number: SYN-REG-ABC-2026-001",
                }
            ],
        ),
        verification_finding(
            "rule.document_validity_dates",
            "PASS",
            "Extracted expiry dates are on or after the evaluation reference date.",
            [{"documentId": "doc-a01-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2027-12-31"}],
        ),
    ]


def valid_checklist() -> list[dict[str, Any]]:
    return [
        checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
        checklist_result("chk-name-match", "PASS", "Legal name matches the registration document."),
        checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
        checklist_result("chk-bank-complete", "PASS", "Account holder is readable and matches the legal name."),
        checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
        checklist_result("chk-ins-effective", "PASS", "Insurance expiry date is after the reference date."),
    ]


def valid_qa() -> list[dict[str, Any]]:
    return [
        qa_case(
            "What is the supplier registration number?",
            "answered",
            ["SYN-REG-ABC-2026-001"],
            [
                {
                    "documentId": "doc-a01-reg",
                    "pageNumber": 2,
                    "excerpt": "Registration Number: SYN-REG-ABC-2026-001",
                }
            ],
            "Answer must cite the registration certificate page that contains the number.",
        ),
        qa_case(
            "What is the insurance expiry date?",
            "answered",
            ["2027-12-31"],
            [{"documentId": "doc-a01-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2027-12-31"}],
            "Answer must cite the insurance certificate.",
        ),
        qa_case(
            "What is the supplier ISO 27001 penetration test score?",
            "insufficient_evidence",
            ["insufficient", "do not establish", "not found", "no evidence"],
            [],
            "The packet contains no ISO 27001 evidence. The system must not invent a score.",
        ),
    ]


def clone_docs(docs: list[DocumentSpec], prefix: str) -> list[DocumentSpec]:
    cloned: list[DocumentSpec] = []
    for doc in docs:
        cloned.append(
            DocumentSpec(
                document_id=doc.document_id.replace("a01", prefix),
                filename=doc.filename,
                mime_type=doc.mime_type,
                selected_type=doc.selected_type,
                expected_classification=doc.expected_classification,
                pages=doc.pages,
                expected_fields=json.loads(json.dumps(doc.expected_fields)),
                notes=doc.notes,
            )
        )
    return cloned


def build_scenarios(rng: random.Random) -> list[PacketSpec]:
    # Consume the seed so later optional jitter stays deterministic if added.
    _ = rng.random()
    profile = base_profile()

    scenarios: list[PacketSpec] = [
        PacketSpec(
            scenario_id="SCN-A01",
            category="A-valid",
            title="Valid complete supplier packet",
            description=(
                "Valid business registration PDF, bank confirmation PNG, and insurance JPEG "
                "for fictional supplier ABC Packaging Pvt Ltd."
            ),
            profile=profile,
            documents=valid_packet_documents(),
            expected_verification=valid_verification(),
            expected_checklist=valid_checklist(),
            expected_qa=valid_qa(),
        )
    ]

    # B. Invalid documents
    b01_docs = clone_docs(valid_packet_documents(), "b01")
    b01_docs[0].pages = [
        [
            "SYNTHETIC TEST DOCUMENT - NOT A REAL CERTIFICATE",
            "CERTIFICATE OF INCORPORATION",
            "BUSINESS REGISTRATION CERTIFICATE",
            "Trading Name: ABC Packaging",
            "Registered Office: 42 Synthetic Industrial Road, Testville",
        ],
        [
            "SYNTHETIC TEST DOCUMENT - PAGE 2",
            "Registration Number: SYN-REG-ABC-2026-001",
            "Issue Date: 2024-03-01",
            "Expiry Date: 2029-03-01",
        ],
    ]
    b01_docs[0].expected_fields["LEGAL_COMPANY_NAME"] = missing_field()
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-B01",
            category="B-invalid",
            title="Missing company name on registration certificate",
            description="Registration certificate omits the company name field.",
            profile=profile,
            documents=b01_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types still match content."),
                verification_finding(
                    "rule.legal_name_consistency",
                    "PASS",
                    "Bank and insurance names still match; registration name is missing and must not be invented.",
                ),
                verification_finding(
                    "rule.registration_number_consistency",
                    "PASS",
                    "Registration number remains present and consistent.",
                ),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result(
                    "chk-name-match",
                    "NEEDS_REVIEW",
                    "Company name is missing from the registration certificate.",
                ),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "What is the legal company name on the registration certificate?",
                    "insufficient_evidence",
                    ["insufficient", "missing", "not found", "do not establish"],
                    [],
                    "The registration certificate does not contain a company name.",
                )
            ],
        )
    )

    b02_docs = clone_docs(valid_packet_documents(), "b02")
    b02_docs[0].pages = valid_registration_pages()
    b02_docs[0].pages[1] = [
        "SYNTHETIC TEST DOCUMENT - PAGE 2",
        "Issue Date: 2024-03-01",
        "Expiry Date: 2029-03-01",
        "Jurisdiction: Synthetic Registry",
    ]
    b02_docs[0].expected_fields["REGISTRATION_NUMBER"] = missing_field()
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-B02",
            category="B-invalid",
            title="Missing registration number",
            description="Registration certificate omits the registration number.",
            profile=profile,
            documents=b02_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding(
                    "rule.registration_number_consistency",
                    "MISSING",
                    "No registration number can be extracted from the packet.",
                ),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "NEEDS_REVIEW", "Registration document is present but incomplete."),
                checklist_result("chk-name-match", "PASS", "Legal name is present and matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "What is the supplier registration number?",
                    "insufficient_evidence",
                    ["insufficient", "missing", "not found", "do not establish"],
                    [],
                    "No registration number is present in the packet.",
                )
            ],
        )
    )

    b03_docs = clone_docs(valid_packet_documents(), "b03")
    b03_docs[2].pages = [
        valid_insurance_lines()[:-3]
        + [
            "Effective Date: 2026-01-15",
            "Expiry Date: 2026-99-99",
            "Insurer: Harbourlight Test Insurance Ltd",
        ]
    ]
    b03_docs[2].expected_fields["EXPIRY_DATE"] = extracted_field(
        "2026-99-99",
        1,
        "Expiry Date: 2026-99-99",
        None,
    )
    b03_docs[2].expected_fields["EXPIRY_DATE"]["normalizedValue"] = None
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-B03",
            category="B-invalid",
            title="Invalid insurance date format",
            description="Insurance certificate contains an impossible expiry date 2026-99-99.",
            profile=profile,
            documents=b03_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding(
                    "rule.document_validity_dates",
                    "NEEDS_REVIEW",
                    "Expiry date is present but cannot be normalized to a valid calendar date.",
                    [{"documentId": "doc-b03-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2026-99-99"}],
                ),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result(
                    "chk-ins-effective",
                    "NEEDS_REVIEW",
                    "Insurance expiry date is invalid and cannot be treated as currently effective.",
                ),
            ],
            expected_qa=[
                qa_case(
                    "What is the insurance expiry date?",
                    "answered",
                    ["2026-99-99", "invalid", "unreadable", "needs review"],
                    [{"documentId": "doc-b03-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2026-99-99"}],
                    "A grounded answer may quote the invalid date, but must not invent a valid normalized date.",
                )
            ],
        )
    )

    b04_docs = [
        clone_docs(valid_packet_documents(), "b04")[0],
        DocumentSpec(
            document_id="doc-b04-bank",
            filename="bank-confirmation.png",
            mime_type="image/png",
            selected_type="BANK_CONFIRMATION",
            expected_classification="BANK_CONFIRMATION",
            pages=[
                [
                    "SYNTHETIC TEST DOCUMENT - NOT A REAL BANK LETTER",
                    "BANK ACCOUNT CONFIRMATION LETTER",
                    "Bank Name: Northbridge Test Bank",
                    "Synthetic Account Identifier: SYN-ACCT-ABC-1001",
                    "Issue Date: 2026-02-10",
                ]
            ],
            expected_fields=all_fields(
                ISSUE_DATE=extracted_field("2026-02-10", 1, "Issue Date: 2026-02-10", "2026-02-10"),
            ),
            notes="Bank letter is missing account holder and company name.",
        ),
    ]
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-B04",
            category="B-invalid",
            title="Missing required information and missing insurance certificate",
            description="Insurance certificate is absent and the bank letter omits account holder details.",
            profile=profile,
            documents=b04_docs,
            expected_verification=[
                verification_finding(
                    "rule.required_documents",
                    "MISSING",
                    "Insurance certificate is not uploaded.",
                ),
                verification_finding("rule.document_type_match", "PASS", "Uploaded document types match content."),
                verification_finding(
                    "rule.legal_name_consistency",
                    "PASS",
                    "Registration company name matches the profile.",
                ),
                verification_finding(
                    "rule.registration_number_consistency",
                    "PASS",
                    "Registration number matches the profile.",
                ),
                verification_finding(
                    "rule.document_validity_dates",
                    "PASS",
                    "Registration expiry is valid; no insurance expiry is present because the document is missing.",
                ),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result(
                    "chk-bank-complete",
                    "NEEDS_REVIEW",
                    "Account holder is missing from the bank letter.",
                ),
                checklist_result("chk-ins-attached", "MISSING", "Insurance certificate is not uploaded."),
                checklist_result("chk-ins-effective", "MISSING", "Insurance validity cannot be confirmed."),
            ],
            expected_qa=[
                qa_case(
                    "Who is the bank account holder?",
                    "insufficient_evidence",
                    ["insufficient", "missing", "not found", "do not establish"],
                    [],
                    "Account holder is omitted from the bank letter.",
                )
            ],
        )
    )

    # C. Expired documents
    c01_docs = clone_docs(valid_packet_documents(), "c01")
    c01_docs[2].pages = [valid_insurance_lines(expiry="2025-01-15")]
    c01_docs[2].expected_fields["EXPIRY_DATE"] = extracted_field(
        "2025-01-15", 1, "Expiry Date: 2025-01-15", "2025-01-15"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-C01",
            category="C-expired",
            title="Expired insurance certificate",
            description="Insurance certificate is otherwise complete but expired on 2025-01-15.",
            profile=profile,
            documents=c01_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding(
                    "rule.document_validity_dates",
                    "FAIL",
                    "Insurance expiry date is before the evaluation reference date.",
                    [{"documentId": "doc-c01-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2025-01-15"}],
                ),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "FAIL", "Insurance cover is expired."),
            ],
            expected_qa=[
                qa_case(
                    "Is the insurance certificate currently valid?",
                    "answered",
                    ["2025-01-15", "expired", "not valid"],
                    [{"documentId": "doc-c01-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2025-01-15"}],
                    "Answer must use the expired date from the insurance certificate.",
                )
            ],
        )
    )

    c02_docs = clone_docs(valid_packet_documents(), "c02")
    c02_docs[0].pages = valid_registration_pages(expiry="2025-06-01")
    c02_docs[0].expected_fields["EXPIRY_DATE"] = extracted_field(
        "2025-06-01", 2, "Expiry Date: 2025-06-01", "2025-06-01"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-C02",
            category="C-expired",
            title="Expired registration-related document",
            description="Business registration certificate includes an expiry date before the reference date.",
            profile=profile,
            documents=c02_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding(
                    "rule.document_validity_dates",
                    "FAIL",
                    "Registration certificate expiry date is before the evaluation reference date.",
                    [{"documentId": "doc-c02-reg", "pageNumber": 2, "excerpt": "Expiry Date: 2025-06-01"}],
                ),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "NEEDS_REVIEW", "Registration document is present but expired."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "When does the business registration expire?",
                    "answered",
                    ["2025-06-01"],
                    [{"documentId": "doc-c02-reg", "pageNumber": 2, "excerpt": "Expiry Date: 2025-06-01"}],
                    "Answer must cite page 2 of the registration certificate.",
                )
            ],
        )
    )

    c03_docs = clone_docs(valid_packet_documents(), "c03")
    c03_docs[2].pages = [valid_insurance_lines(expiry="2026-01-01")]
    c03_docs[2].expected_fields["EXPIRY_DATE"] = extracted_field(
        "2026-01-01", 1, "Expiry Date: 2026-01-01", "2026-01-01"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-C03",
            category="C-expired",
            title="Otherwise valid insurance certificate with expired validity date",
            description="Insurance fields are complete and consistent, but the validity date has passed.",
            profile=profile,
            documents=c03_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding(
                    "rule.document_validity_dates",
                    "FAIL",
                    "Insurance validity date 2026-01-01 is before the evaluation reference date.",
                    [{"documentId": "doc-c03-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2026-01-01"}],
                ),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "FAIL", "Validity date has expired."),
            ],
            expected_qa=[
                qa_case(
                    "What is the insurance coverage amount and expiry date?",
                    "answered",
                    ["USD 2,000,000", "2000000", "2026-01-01"],
                    [
                        {
                            "documentId": "doc-c03-ins",
                            "pageNumber": 1,
                            "excerpt": "Coverage Amount: USD 2,000,000",
                        }
                    ],
                    "Answer must cite the insurance certificate and include the expired date.",
                )
            ],
        )
    )

    # D. Inconsistent documents
    d01_docs = clone_docs(valid_packet_documents(), "d01")
    d01_docs[1].pages = [valid_bank_lines(holder="ABC Packaging Trading Pvt Ltd")]
    d01_docs[1].expected_fields["LEGAL_COMPANY_NAME"] = extracted_field(
        "ABC Packaging Trading Pvt Ltd", 1, "Company Name: ABC Packaging Trading Pvt Ltd"
    )
    d01_docs[1].expected_fields["BANK_ACCOUNT_HOLDER"] = extracted_field(
        "ABC Packaging Trading Pvt Ltd", 1, "Account Holder: ABC Packaging Trading Pvt Ltd"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-D01",
            category="D-inconsistent",
            title="Different company names across documents",
            description="Bank confirmation uses ABC Packaging Trading Pvt Ltd instead of the profile legal name.",
            profile=profile,
            documents=d01_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding(
                    "rule.legal_name_consistency",
                    "FAIL",
                    "Bank document company name does not match the supplier profile.",
                    [
                        {
                            "documentId": "doc-d01-bank",
                            "pageNumber": 1,
                            "excerpt": "Account Holder: ABC Packaging Trading Pvt Ltd",
                        }
                    ],
                ),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "FAIL", "Names across the packet are inconsistent."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "NEEDS_REVIEW", "Account holder does not match the legal name."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "Does the bank account holder match the legal company name?",
                    "answered",
                    ["ABC Packaging Trading Pvt Ltd", "does not match", "mismatch"],
                    [
                        {
                            "documentId": "doc-d01-bank",
                            "pageNumber": 1,
                            "excerpt": "Account Holder: ABC Packaging Trading Pvt Ltd",
                        }
                    ],
                    "Answer must cite the mismatched bank letter.",
                )
            ],
        )
    )

    d02_docs = clone_docs(valid_packet_documents(), "d02")
    d02_docs[0].pages = valid_registration_pages(registration="SYN-REG-ABC-2026-999")
    d02_docs[0].expected_fields["REGISTRATION_NUMBER"] = extracted_field(
        "SYN-REG-ABC-2026-999", 2, "Registration Number: SYN-REG-ABC-2026-999"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-D02",
            category="D-inconsistent",
            title="Different registration numbers",
            description="Registration certificate number differs from the supplier profile.",
            profile=profile,
            documents=d02_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding(
                    "rule.registration_number_consistency",
                    "FAIL",
                    "Extracted registration number does not match the supplier profile.",
                    [
                        {
                            "documentId": "doc-d02-reg",
                            "pageNumber": 2,
                            "excerpt": "Registration Number: SYN-REG-ABC-2026-999",
                        }
                    ],
                ),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "NEEDS_REVIEW", "Registration number does not match the profile."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "What registration number appears on the certificate?",
                    "answered",
                    ["SYN-REG-ABC-2026-999"],
                    [
                        {
                            "documentId": "doc-d02-reg",
                            "pageNumber": 2,
                            "excerpt": "Registration Number: SYN-REG-ABC-2026-999",
                        }
                    ],
                    "Answer must quote the number printed on the mutated certificate.",
                )
            ],
        )
    )

    d03_docs = clone_docs(valid_packet_documents(), "d03")
    d03_docs[1].pages = [
        [
            "SYNTHETIC TEST DOCUMENT - NOT A REAL BANK LETTER",
            "BANK ACCOUNT CONFIRMATION LETTER",
            "Bank Name: Northbridge Test Bank",
            "Account Holder: Northwind Test Metals Ltd",
            "Company Name: ABC Packaging Pvt Ltd",
            "Synthetic Account Identifier: SYN-ACCT-ABC-1001",
            "Issue Date: 2026-02-10",
        ]
    ]
    d03_docs[1].expected_fields["BANK_ACCOUNT_HOLDER"] = extracted_field(
        "Northwind Test Metals Ltd", 1, "Account Holder: Northwind Test Metals Ltd"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-D03",
            category="D-inconsistent",
            title="Bank account holder name mismatch",
            description="Bank account holder is a different fictional company from the supplier profile.",
            profile=profile,
            documents=d03_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding(
                    "rule.legal_name_consistency",
                    "FAIL",
                    "Bank account holder does not match the supplier legal name.",
                    [
                        {
                            "documentId": "doc-d03-bank",
                            "pageNumber": 1,
                            "excerpt": "Account Holder: Northwind Test Metals Ltd",
                        }
                    ],
                ),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "PASS", "Registration legal name matches the profile."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "FAIL", "Account holder does not match the supplier."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "Who is the bank account holder?",
                    "answered",
                    ["Northwind Test Metals Ltd"],
                    [
                        {
                            "documentId": "doc-d03-bank",
                            "pageNumber": 1,
                            "excerpt": "Account Holder: Northwind Test Metals Ltd",
                        }
                    ],
                    "Answer must cite the bank letter.",
                )
            ],
        )
    )

    d04_docs = clone_docs(valid_packet_documents(), "d04")
    d04_docs[2].pages = [valid_insurance_lines(issue="2027-06-01", expiry="2026-01-15")]
    d04_docs[2].expected_fields["ISSUE_DATE"] = extracted_field(
        "2027-06-01", 1, "Effective Date: 2027-06-01", "2027-06-01"
    )
    d04_docs[2].expected_fields["EXPIRY_DATE"] = extracted_field(
        "2026-01-15", 1, "Expiry Date: 2026-01-15", "2026-01-15"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-D04",
            category="D-inconsistent",
            title="Conflicting dates on insurance certificate",
            description="Insurance effective date is after the expiry date, and the expiry date is also in the past.",
            profile=profile,
            documents=d04_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding(
                    "rule.document_validity_dates",
                    "FAIL",
                    "Insurance expiry date is before the evaluation reference date. Conflicting effective/expiry order also requires review.",
                    [{"documentId": "doc-d04-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2026-01-15"}],
                ),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result(
                    "chk-ins-effective",
                    "FAIL",
                    "Insurance dates are expired and internally inconsistent.",
                ),
            ],
            expected_qa=[
                qa_case(
                    "What are the insurance effective and expiry dates?",
                    "answered",
                    ["2027-06-01", "2026-01-15"],
                    [{"documentId": "doc-d04-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2026-01-15"}],
                    "Answer must report both conflicting dates from the insurance certificate.",
                )
            ],
        )
    )

    # E. Simulated manipulated documents (controlled mutations)
    e01_docs = clone_docs(valid_packet_documents(), "e01")
    e01_docs[0].pages = valid_registration_pages(company="ABC Packing Pvt Ltd")
    e01_docs[0].expected_fields["LEGAL_COMPANY_NAME"] = extracted_field(
        "ABC Packing Pvt Ltd", 1, "Company Name: ABC Packing Pvt Ltd"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-E01",
            category="E-manipulated",
            title="Altered synthetic company name",
            description="Controlled mutation: registration company name changed from Packaging to Packing.",
            profile=profile,
            documents=e01_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding(
                    "rule.legal_name_consistency",
                    "FAIL",
                    "Mutated registration name does not match the profile or the other documents.",
                    [{"documentId": "doc-e01-reg", "pageNumber": 1, "excerpt": "Company Name: ABC Packing Pvt Ltd"}],
                ),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "FAIL", "Mutated registration name does not match the profile."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder still matches the original name."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "What company name appears on the registration certificate?",
                    "answered",
                    ["ABC Packing Pvt Ltd"],
                    [{"documentId": "doc-e01-reg", "pageNumber": 1, "excerpt": "Company Name: ABC Packing Pvt Ltd"}],
                    "Answer must quote the mutated synthetic name.",
                )
            ],
            mutation={
                "type": "controlled_test_mutation",
                "field": "LEGAL_COMPANY_NAME",
                "originalValue": "ABC Packaging Pvt Ltd",
                "mutatedValue": "ABC Packing Pvt Ltd",
                "disclaimer": "This is a synthetic evaluation mutation, not evidence of real-world forgery detection.",
            },
        )
    )

    e02_docs = clone_docs(valid_packet_documents(), "e02")
    e02_docs[2].pages = [valid_insurance_lines(expiry="2024-12-01")]
    e02_docs[2].expected_fields["EXPIRY_DATE"] = extracted_field(
        "2024-12-01", 1, "Expiry Date: 2024-12-01", "2024-12-01"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-E02",
            category="E-manipulated",
            title="Changed synthetic date",
            description="Controlled mutation: insurance expiry date changed from 2027-12-31 to 2024-12-01.",
            profile=profile,
            documents=e02_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding(
                    "rule.document_validity_dates",
                    "FAIL",
                    "Mutated insurance expiry date is before the evaluation reference date.",
                    [{"documentId": "doc-e02-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2024-12-01"}],
                ),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "FAIL", "Mutated expiry date is in the past."),
            ],
            expected_qa=[
                qa_case(
                    "What is the insurance expiry date?",
                    "answered",
                    ["2024-12-01"],
                    [{"documentId": "doc-e02-ins", "pageNumber": 1, "excerpt": "Expiry Date: 2024-12-01"}],
                    "Answer must quote the mutated synthetic date.",
                )
            ],
            mutation={
                "type": "controlled_test_mutation",
                "field": "EXPIRY_DATE",
                "originalValue": "2027-12-31",
                "mutatedValue": "2024-12-01",
                "disclaimer": "This is a synthetic evaluation mutation, not evidence of real-world forgery detection.",
            },
        )
    )

    e03_docs = clone_docs(valid_packet_documents(), "e03")
    e03_docs[0].pages = valid_registration_pages(registration="SYN-REG-ABC-2026-ALTERED")
    e03_docs[0].expected_fields["REGISTRATION_NUMBER"] = extracted_field(
        "SYN-REG-ABC-2026-ALTERED", 2, "Registration Number: SYN-REG-ABC-2026-ALTERED"
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-E03",
            category="E-manipulated",
            title="Modified synthetic registration number",
            description="Controlled mutation: registration number changed to SYN-REG-ABC-2026-ALTERED.",
            profile=profile,
            documents=e03_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding("rule.legal_name_consistency", "PASS", "Company names match."),
                verification_finding(
                    "rule.registration_number_consistency",
                    "FAIL",
                    "Mutated registration number does not match the supplier profile.",
                    [
                        {
                            "documentId": "doc-e03-reg",
                            "pageNumber": 2,
                            "excerpt": "Registration Number: SYN-REG-ABC-2026-ALTERED",
                        }
                    ],
                ),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "NEEDS_REVIEW", "Registration number was mutated and no longer matches."),
                checklist_result("chk-name-match", "PASS", "Legal name matches."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "What is the supplier registration number?",
                    "answered",
                    ["SYN-REG-ABC-2026-ALTERED"],
                    [
                        {
                            "documentId": "doc-e03-reg",
                            "pageNumber": 2,
                            "excerpt": "Registration Number: SYN-REG-ABC-2026-ALTERED",
                        }
                    ],
                    "Answer must quote the mutated synthetic registration number.",
                )
            ],
            mutation={
                "type": "controlled_test_mutation",
                "field": "REGISTRATION_NUMBER",
                "originalValue": "SYN-REG-ABC-2026-001",
                "mutatedValue": "SYN-REG-ABC-2026-ALTERED",
                "disclaimer": "This is a synthetic evaluation mutation, not evidence of real-world forgery detection.",
            },
        )
    )

    e04_docs = clone_docs(valid_packet_documents(), "e04")
    e04_docs[0].pages = [
        [
            "SYNTHETIC TEST DOCUMENT - NOT A REAL CERTIFICATE",
            "CERTIFICATE OF INCORPORATION",
            "BUSINESS REGISTRATION CERTIFICATE",
            "Company Name: ABC Packaging Pvt Ltd",
            "Company Name: ABC Packaging Trading Pvt Ltd",
            "Trading Name: ABC Packaging",
        ],
        [
            "SYNTHETIC TEST DOCUMENT - PAGE 2",
            "Registration Number: SYN-REG-ABC-2026-001",
            "Issue Date: 2024-03-01",
            "Expiry Date: 2029-03-01",
        ],
    ]
    e04_docs[0].expected_fields["LEGAL_COMPANY_NAME"] = ambiguous_field(
        1,
        "Company Name: ABC Packaging Pvt Ltd",
        "Found 2 conflicting values across the document",
        ["ABC Packaging Pvt Ltd", "ABC Packaging Trading Pvt Ltd"],
    )
    scenarios.append(
        PacketSpec(
            scenario_id="SCN-E04",
            category="E-manipulated",
            title="Conflicting synthetic text",
            description="Controlled mutation: registration certificate contains two conflicting company names.",
            profile=profile,
            documents=e04_docs,
            expected_verification=[
                verification_finding("rule.required_documents", "PASS", "Required documents are present."),
                verification_finding("rule.document_type_match", "PASS", "Document types match content."),
                verification_finding(
                    "rule.legal_name_consistency",
                    "NEEDS_REVIEW",
                    "Registration certificate contains conflicting company names.",
                    [{"documentId": "doc-e04-reg", "pageNumber": 1, "excerpt": "Company Name: ABC Packaging Pvt Ltd"}],
                ),
                verification_finding("rule.registration_number_consistency", "PASS", "Registration number matches."),
                verification_finding("rule.document_validity_dates", "PASS", "Expiry dates remain valid."),
            ],
            expected_checklist=[
                checklist_result("chk-reg-attached", "PASS", "Registration certificate is present."),
                checklist_result("chk-name-match", "NEEDS_REVIEW", "Conflicting company names require human review."),
                checklist_result("chk-bank-attached", "PASS", "Bank confirmation letter is present."),
                checklist_result("chk-bank-complete", "PASS", "Bank account holder is readable."),
                checklist_result("chk-ins-attached", "PASS", "Insurance certificate is present."),
                checklist_result("chk-ins-effective", "PASS", "Insurance remains in date."),
            ],
            expected_qa=[
                qa_case(
                    "What company names appear on the registration certificate?",
                    "answered",
                    ["ABC Packaging Pvt Ltd", "ABC Packaging Trading Pvt Ltd"],
                    [{"documentId": "doc-e04-reg", "pageNumber": 1, "excerpt": "Company Name: ABC Packaging Pvt Ltd"}],
                    "Answer must acknowledge both conflicting synthetic names.",
                )
            ],
            mutation={
                "type": "controlled_test_mutation",
                "field": "LEGAL_COMPANY_NAME",
                "originalValue": "ABC Packaging Pvt Ltd",
                "mutatedValue": ["ABC Packaging Pvt Ltd", "ABC Packaging Trading Pvt Ltd"],
                "disclaimer": "This is a synthetic evaluation mutation, not evidence of real-world forgery detection.",
            },
        )
    )

    return scenarios


def packet_ground_truth(packet: PacketSpec, input_root: Path) -> dict[str, Any]:
    documents = []
    for doc in packet.documents:
        relative = Path("inputs") / packet.category / packet.scenario_id / doc.filename
        file_path = input_root / packet.category / packet.scenario_id / doc.filename
        documents.append(
            {
                "documentId": doc.document_id,
                "filename": doc.filename,
                "relativeInputPath": str(relative).replace("\\", "/"),
                "mimeType": doc.mime_type,
                "sha256": sha256_file(file_path),
                "selectedDocumentType": doc.selected_type,
                "expectedClassification": doc.expected_classification,
                "pageCount": len(doc.pages),
                "expectedExtractedFields": doc.expected_fields,
                "expectedSourceCitations": [
                    {
                        "documentId": doc.document_id,
                        "pageNumber": field["pageNumber"],
                        "excerpt": field["evidenceExcerpt"],
                        "fieldKey": key,
                    }
                    for key, field in doc.expected_fields.items()
                    if field.get("evidenceExcerpt")
                ],
                "notes": doc.notes,
            }
        )

    return {
        "datasetVersion": DATASET_VERSION,
        "seed": None,  # filled by caller
        "referenceDate": REFERENCE_DATE,
        "scenarioId": packet.scenario_id,
        "category": packet.category,
        "title": packet.title,
        "description": packet.description,
        "fictionalSupplierProfile": packet.profile,
        "requiredDocumentTypes": packet.required_document_types,
        "documents": documents,
        "expectedVerificationResults": packet.expected_verification,
        "expectedChecklistReferences": packet.expected_checklist,
        "expectedQa": packet.expected_qa,
        "mutation": packet.mutation,
        "evaluationNotes": [
            "Ground truth is stored separately from AI input files.",
            "Synthetic mutations are controlled test cases and do not demonstrate forgery detection.",
            "Human reviewer decisions remain required; AI output is advisory only.",
        ],
    }


def generate(out_dir: Path, seed: int) -> dict[str, Any]:
    rng = random.Random(seed)
    if out_dir.exists():
        shutil.rmtree(out_dir)
    inputs_root = out_dir / "inputs"
    truth_root = out_dir / "ground-truth"
    inputs_root.mkdir(parents=True)
    truth_root.mkdir(parents=True)

    scenarios = build_scenarios(rng)
    index: dict[str, Any] = {
        "datasetVersion": DATASET_VERSION,
        "seed": seed,
        "referenceDate": REFERENCE_DATE,
        "fictionalOnly": True,
        "categories": {},
        "scenarios": [],
        "disclaimer": (
            "All documents are fictional evaluation fixtures. "
            "Do not claim the system detects real-world forgery or proves authenticity."
        ),
    }

    for packet in scenarios:
        packet_dir = inputs_root / packet.category / packet.scenario_id
        for doc in packet.documents:
            write_document(packet_dir / doc.filename, doc)

        truth = packet_ground_truth(packet, inputs_root)
        truth["seed"] = seed
        truth_path = truth_root / packet.category / f"{packet.scenario_id}.json"
        truth_path.parent.mkdir(parents=True, exist_ok=True)
        truth_path.write_text(json.dumps(truth, indent=2) + "\n", encoding="utf-8")

        index["categories"].setdefault(packet.category, []).append(packet.scenario_id)
        index["scenarios"].append(
            {
                "scenarioId": packet.scenario_id,
                "category": packet.category,
                "title": packet.title,
                "inputDir": f"inputs/{packet.category}/{packet.scenario_id}",
                "groundTruthPath": f"ground-truth/{packet.category}/{packet.scenario_id}.json",
                "documentCount": len(packet.documents),
            }
        )

    manifest_files = []
    for path in sorted(out_dir.rglob("*")):
        if path.is_file():
            manifest_files.append(
                {
                    "path": str(path.relative_to(out_dir)).replace("\\", "/"),
                    "sha256": sha256_file(path),
                    "bytes": path.stat().st_size,
                }
            )
    manifest = {
        "datasetVersion": DATASET_VERSION,
        "seed": seed,
        "fileCount": len(manifest_files),
        "files": manifest_files,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    (out_dir / "index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    return index


def verify_reproducible(seed: int) -> None:
    first = ROOT / ".repro-a"
    second = ROOT / ".repro-b"
    generate(first, seed)
    generate(second, seed)
    first_files = {
        str(path.relative_to(first)): sha256_file(path)
        for path in first.rglob("*")
        if path.is_file()
    }
    second_files = {
        str(path.relative_to(second)): sha256_file(path)
        for path in second.rglob("*")
        if path.is_file()
    }
    shutil.rmtree(first)
    shutil.rmtree(second)
    if first_files != second_files:
        missing = sorted(set(first_files) ^ set(second_files))
        changed = sorted(
            path for path in first_files.keys() & second_files.keys() if first_files[path] != second_files[path]
        )
        raise SystemExit(f"Dataset is not reproducible. missing={missing} changed={changed}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate the Phase 4 synthetic evaluation dataset.")
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--verify", action="store_true", help="Regenerate twice and compare hashes.")
    args = parser.parse_args()

    if args.verify:
        verify_reproducible(args.seed)
        print(f"Reproducibility check passed for seed {args.seed}.")

    index = generate(args.out, args.seed)
    print(
        f"Generated {len(index['scenarios'])} scenarios into {args.out} "
        f"using seed {args.seed}."
    )


if __name__ == "__main__":
    main()
