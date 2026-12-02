"""Demo worklist: CT orders across body regions and clinical pathways.

Patients are on the SIIM hackathon FHIR server: Synthea patients with kidney labs, and the SIIM
personas, who have DICOM studies but no labs. protocoliq.fhir.seed adds the allergy / AKI /
dialysis / borderline-eGFR situations noted below.
"""

from protocoliq.models import ImagingOrder

STEVE = "cb71f7f5-7cd5-b92a-0769-5db6d55593cf"  # 64 M, CKD 3, diabetic kidney disease, shellfish allergy
SALLY = "414a8426-6888-abe6-57c2-e120ce72507e"  # 74 F, eGFR 14 (2023)
MIGDALIA = "cb903fa4-7104-885e-0b61-fc01d6b65211"  # 71 F, eGFR 57 (46 days old)
IRVIN = "8da0d79a-ff03-d1dd-1c36-b4f1459a146b"  # 76 M, eGFR 115
WELDON = "a5816d82-fffa-ca66-cfe8-4c4696beed52"  # 93 M, eGFR 84
WYATT = "ceb4efbf-6006-5f31-3de3-c25e7ea1778b"  # 63 M, seeded eGFR 38
ULRIKE = "3d89c3ed-5653-c6e4-3101-d10a30d616df"  # 54 F, breast cancer, seeded contrast allergy (hives)
ZACKARY = "9545ef3d-5ccb-848d-b126-737ebf1f14c2"  # 66 M, metformin, seeded AKI + eGFR 24
SHARILYN = "07a65e43-10f9-f681-5f51-6aa773ed6d4a"  # 64 F, seeded dialysis + eGFR 8
ALFONSO = "7468408f-a0e2-1c33-3ce3-cb204f112abd"  # 61 M, eGFR 82
DOUGLAS = "f9d43864-14de-7254-e382-ce5943093a77"  # 91 M, metformin, eGFR 73, larynx cancer
JOE, JEAN, THIERRY, JESSICA, RAVI, NEELA, JAMES = (
    "siimjoe", "siimjean", "siimthierry", "siimjessica", "siimravi", "siimneela", "siimjames",
)  # SIIM personas: real DICOM priors, no labs

ED = ("ED · Emergency Dept", "Emergency Medicine")
TRAUMA = ("ED · Trauma Bay", "Trauma Surgery")
WARD = ("Inpatient · Surgery Ward", "General Surgery")
ONC = ("Outpatient · Cancer Center", "Medical Oncology")
ENT = ("Outpatient · ENT Clinic", "Otolaryngology")
GI = ("Outpatient · GI Clinic", "Gastroenterology")
URO = ("Outpatient · Urology Clinic", "Urology")
PCP = ("Outpatient · Primary Care", "Family Medicine")


def _o(n: int, pid: str, text: str, reason: str, priority: str = "routine", where: tuple[str, str] = PCP) -> ImagingOrder:
    """priority is the order's own (FHIR ServiceRequest.priority). It sorts the worklist, and a STAT order is
    not held for a missing or old eGFR (engine.contrast_rules)."""
    return ImagingOrder(order_id=f"demo-{n:03d}", patient_id=pid, text=text, reason=reason, priority=priority,
                        setting=where[0], requester=where[1])


DEMO_ORDERS: list[ImagingOrder] = [
    # --- head and neck
    _o(6, IRVIN, "CT head without IV contrast",
       "Fall at home with head strike. On apixaban. Brief confusion afterwards.", "stat", ED),
    _o(7, WELDON, "CTA head and neck with IV contrast",
       "Sudden left-sided weakness and slurred speech. Last known well 1 hour ago.", "stat", ED),
    _o(20, JAMES, "CT head without IV contrast",
       "Sudden severe headache, worst of life, reached maximum within a minute. Onset 2 hours ago.", "stat", ED),
    _o(19, NEELA, "CT neck with IV contrast",
       "Squamous cell carcinoma of the tongue. Pretreatment staging.", "routine", ENT),
    # --- chest
    _o(4, STEVE, "CT chest with IV contrast",
       "Acute shortness of breath, tachycardia. Suspected pulmonary embolism, high pretest probability.", "stat", ED),
    _o(8, WYATT, "CT chest with IV contrast",
       "Sudden tearing chest pain radiating to the back. Blood pressure differs between arms. Suspected aortic dissection.", "stat", ED),
    _o(14, JOE, "CT chest with IV contrast",
       "Lung adenocarcinoma. Surveillance after completing therapy.", "routine", ONC),
    _o(15, JEAN, "CT chest with IV contrast",
       "Lung cancer screening. Former smoker, 40 pack-years, quit 5 years ago. No symptoms.", "routine", PCP),
    # --- multi-region
    _o(12, ALFONSO, "CT chest abdomen and pelvis with IV contrast",
       "Restrained driver in a high-speed collision. Hypotensive on arrival. Major blunt trauma.", "stat", TRAUMA),
    _o(9, ULRIKE, "CT chest abdomen and pelvis with IV contrast",
       "Invasive breast cancer. Assessing response to neoadjuvant chemotherapy.", "routine", ONC),
    # --- abdomen and pelvis
    _o(1, STEVE, "CT abdomen without IV contrast",
       "Pancreatic mass on outpatient ultrasound, 10 lb weight loss. Suspected pancreatic cancer.", "routine", GI),
    _o(2, SALLY, "CT abdomen with IV contrast",
       "Pancreatic mass on ultrasound. Suspected pancreatic cancer.", "routine", GI),
    _o(5, MIGDALIA, "CT abdomen with IV contrast",
       "Indeterminate 2 cm liver lesion on ultrasound. Initial characterization.", "routine", GI),
    _o(16, THIERRY, "CT abdomen and pelvis with IV contrast",
       "Right lower quadrant pain, fever, leukocytosis. Suspected appendicitis.", "asap", ED),
    _o(10, ZACKARY, "CT abdomen and pelvis with IV contrast",
       "Vomiting, distension, no flatus for 2 days. Prior appendectomy. Suspected small-bowel obstruction.", "asap", WARD),
    _o(11, SHARILYN, "CT abdomen and pelvis with IV contrast",
       "Left lower quadrant pain and fever. Suspected diverticulitis.", "asap", ED),
    _o(13, DOUGLAS, "CTA abdomen and pelvis with IV contrast",
       "Large-volume bright red blood per rectum. Heart rate 118. Suspected active lower GI bleeding.", "stat", ED),
    _o(18, RAVI, "CT abdomen with IV contrast",
       "Right upper quadrant pain and fever. Suspected acute cholecystitis.", "asap", ED),
    # --- urinary tract
    _o(3, MIGDALIA, "CT abdomen and pelvis with IV contrast",
       "Acute onset left flank pain and hematuria. Suspected kidney stone. No prior stone history.", "asap", ED),
    _o(17, JESSICA, "CT abdomen and pelvis without and with IV contrast",
       "Painless gross hematuria. Smoker.", "routine", URO),
]
