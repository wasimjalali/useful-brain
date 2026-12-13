"""Data for the Brightwell files that exist only as images, scans or tables.

Every value here comes from content/brightwell-source/fact-sheet.md section 7. Text documents never
repeat these facts, so questions about them can only be answered from these files.
"""

import datetime as dt

ORG_CHART = {
    "name": "Maren Holt",
    "title": "Chief Executive Officer",
    "office": "Denver",
    "reports": [
        {
            "name": "Priya Natarajan",
            "title": "Chief Financial Officer",
            "office": "Denver",
            "reports": [
                {"name": "Julia Kowalski", "title": "Controller", "office": "Denver"},
                {"name": "Carlos Medina", "title": "Payroll Manager", "office": "Denver"},
            ],
        },
        {
            "name": "Daniel Okafor",
            "title": "Chief Technology Officer",
            "office": "Denver",
            "reports": [
                {
                    "name": "Ravi Menon",
                    "title": "VP Engineering",
                    "office": "Dublin",
                    "reports": [
                        {"name": "Wei Chen", "title": "Engineering Manager, Hub", "office": "Denver"},
                        {"name": "Saoirse Kavanagh", "title": "Engineering Manager, Relay", "office": "Dublin"},
                    ],
                },
                {"name": "Hannah Brandt", "title": "Chief Information Security Officer", "office": "Denver"},
                {"name": "Noor Siddiqui", "title": "IT Director", "office": "Denver"},
                {"name": "Bianca Rossi", "title": "Lantern Product Lead", "office": "Toronto"},
            ],
        },
        {
            "name": "Owen Castellano",
            "title": "Chief Operating Officer",
            "office": "Toronto",
            "reports": [
                {
                    "name": "Grace Abernathy",
                    "title": "VP Customer Support",
                    "office": "Toronto",
                    "reports": [
                        {"name": "Luis Ortega", "title": "Support Manager, Denver", "office": "Denver"},
                        {"name": "Fiona Gallagher", "title": "Support Manager, Dublin", "office": "Dublin"},
                        {"name": "Amara Nwosu", "title": "Support Lead, Toronto", "office": "Toronto"},
                    ],
                },
                {"name": "Tomás Reilly", "title": "Head of Facilities", "office": "Dublin"},
            ],
        },
        {
            "name": "Leila Haddad",
            "title": "Chief People Officer",
            "office": "Dublin",
            "reports": [{"name": "Simone Achebe", "title": "Talent Acquisition Lead", "office": "Toronto"}],
        },
        {
            "name": "Ingrid Solberg",
            "title": "General Counsel",
            "office": "Dublin",
            "reports": [{"name": "Aoife Brennan", "title": "Data Protection Officer", "office": "Dublin"}],
        },
        {
            "name": "Marcus Fennimore",
            "title": "VP Sales",
            "office": "Denver",
            "reports": [
                {"name": "Elena Varga", "title": "Deal Desk Lead", "office": "Denver"},
                {"name": "Kenji Watanabe", "title": "Partner Program Manager", "office": "Toronto"},
            ],
        },
    ],
}

# (date, occasion, closed offices). "All" closes Denver, Dublin and Toronto.
ALL = ("Denver", "Dublin", "Toronto")
CLOSURES_2027 = [
    ("2027-01-01", "New Year's Day", ALL),
    ("2027-01-18", "Martin Luther King Jr. Day", ("Denver",)),
    ("2027-02-15", "Presidents' Day / Family Day", ("Denver", "Toronto")),
    ("2027-03-17", "St. Patrick's Day", ("Dublin",)),
    ("2027-03-26", "Good Friday", ("Toronto",)),
    ("2027-03-29", "Easter Monday", ("Dublin",)),
    ("2027-05-03", "May Bank Holiday", ("Dublin",)),
    ("2027-05-24", "Victoria Day", ("Toronto",)),
    ("2027-05-31", "Memorial Day", ("Denver",)),
    ("2027-06-07", "June Bank Holiday", ("Dublin",)),
    ("2027-06-11", "Brightwell Day", ALL),
    ("2027-07-01", "Canada Day", ("Toronto",)),
    ("2027-07-05", "Independence Day (observed)", ("Denver",)),
    ("2027-08-02", "August Bank Holiday / Civic Holiday", ("Dublin", "Toronto")),
    ("2027-09-06", "Labor Day / Labour Day", ("Denver", "Toronto")),
    ("2027-10-11", "Thanksgiving (Canada)", ("Toronto",)),
    ("2027-10-25", "October Bank Holiday", ("Dublin",)),
    ("2027-11-25", "Thanksgiving (US)", ("Denver",)),
    ("2027-11-26", "Day after Thanksgiving", ("Denver",)),
    ("2027-12-24", "Year-end shutdown begins", ALL),
    ("2027-12-27", "Year-end shutdown (Christmas observed)", ALL),
    ("2027-12-28", "Year-end shutdown (St. Stephen's / Boxing Day observed)", ALL),
    ("2027-12-29", "Year-end shutdown", ALL),
    ("2027-12-30", "Year-end shutdown", ALL),
    ("2027-12-31", "Year-end shutdown", ALL),
]

# department -> (Denver, Dublin, Toronto) headcount and open roles, as of 2026-11-30.
HEADCOUNT = [
    ("engineering", (92, 70, 28), (6, 5, 2)),
    ("support", (34, 29, 33), (3, 2, 4)),
    ("sales", (46, 22, 17), (4, 2, 1)),
    ("operations", (14, 7, 9), (1, 0, 1)),
    ("finance", (15, 6, 3), (1, 1, 0)),
    ("hr", (9, 6, 3), (0, 1, 0)),
    ("legal", (4, 6, 1), (0, 1, 0)),
    ("executive", (6, 2, 1), (0, 0, 0)),
]
OFFICES = ("Denver", "Dublin", "Toronto")

# USD thousands: (FY2026 forecast, FY2027 budget).
BUDGET = [
    ("Engineering", 33950, 38400),
    ("Customer Support", 8900, 9850),
    ("Sales", 14100, 16200),
    ("Operations", 5800, 6300),
    ("Finance", 2950, 3150),
    ("People (HR)", 2450, 2700),
    ("Legal", 2050, 2250),
    ("Executive", 3700, 3900),
]
BUDGET_ASSUMPTIONS = [
    ("FY2027 revenue plan (USD millions)", "118.0"),
    ("Revenue growth target", "24%"),
    ("Plan exchange rate EUR to USD", "1.09"),
    ("Plan exchange rate CAD to USD", "0.73"),
    ("Net new headcount in FY2027", "41"),
    ("Approved by the board", "2026-12-10"),
]

# SKU, product, unit, list price USD (billed annually), minimum.
PRICE_LIST = [
    ("HUB-ESS", "Hub Essentials", "per user per month", 29, "10 users"),
    ("HUB-PRO", "Hub Professional", "per user per month", 54, "25 users"),
    ("HUB-ENT", "Hub Enterprise", "per user per month", 89, "100 users"),
    ("RLY-STD", "Relay Standard", "per connector per month", 150, "1 connector"),
    ("RLY-PRM", "Relay Premium (unlimited connectors)", "per organization per month", 2400, "none"),
    ("LTN-BAS", "Lantern Basic", "per organization per month", 600, "none"),
    ("LTN-PLS", "Lantern Plus", "per organization per month", 1350, "none"),
    ("INS-ADD", "Insight add-on", "per user per month", 12, "same seats as Hub"),
    ("SVC-ONB", "Onboarding package", "one-time", 7500, "none"),
]
PRICE_NOTES = [
    ("Price list", "BW-PL-2027"),
    ("Effective", "2027-01-01"),
    ("Monthly billing uplift", "20% above the annual-billing price"),
    ("EUR price", "USD price x 0.93"),
    ("CAD price", "USD price x 1.36"),
    ("Premium Support (SVC-PRE)", "15% of the annual subscription"),
    ("Owner", "Deal Desk"),
]

ON_CALL_HUB = ["Jordan Pike", "Mei Lin Tan", "Andre Silva", "Kofi Mensah", "Rachel Stein", "Tariq Aziz"]
ON_CALL_RELAY = ["Niamh Doyle", "Pavel Novak", "Clara Byrne", "Eoin Walsh", "Lucia Ferreira", "Ronan Healy"]
ON_CALL_START = dt.date(2027, 1, 4)
ON_CALL_WEEKS = 13

WHITEBOARD_LINES = [
    ("RELAY 5 LAUNCH PLAN", "#1f3fa6", 74),
    ("GA date: Mon Mar 8, 2027", "#c0262d", 58),
    ("Beta: 14 customers, starts Jan 11", "#1b1b1b", 52),
    ("Owner: Saoirse K. (Relay eng)", "#1b1b1b", 52),
    ("Launch webinar: Wed Mar 10", "#1f3fa6", 52),
    ("Relay Premium price: NO change", "#1b1b1b", 52),
    ("Blockers: SOC 2 bridge letter, docs", "#c0262d", 52),
]

VENDOR_EXCEPTION = {
    "form": "F-150 Vendor Exception Approval",
    "request": "EX-2026-0147",
    "date": "2026-10-09",
    "requester": "Tomás Reilly, Head of Facilities (Dublin)",
    "vendor": "Larkspur Acoustic Interiors Ltd",
    "purpose": "Acoustic panel installation, Dublin office floor 2",
    "amount": "EUR 38,900 (approx. USD 42,400)",
    "reason": "Sole source: the only installer certified for the building's fire rating.",
    "quotes": "1 quote obtained; 2 required for USD 25,000 to 100,000",
    "signatures": [
        ("Chief Financial Officer", "Priya Natarajan", "2026-10-14"),
        ("General Counsel", "Ingrid Solberg", "2026-10-16"),
    ],
}

TORONTO_LEASE = [
    ("Premises", "88 Larkspur Avenue, Floor 14, Toronto, Ontario"),
    ("Landlord", "Harborview Properties Inc."),
    ("Tenant", "Brightwell Software, Inc."),
    ("Rentable area", "21,500 square feet"),
    ("Term", "2022-09-01 to 2029-08-31 (7 years)"),
    ("Base rent", "CAD 61,400 per month"),
    ("Escalation", "2.5% on each September 1"),
    ("Renewal option", "One 5-year option; written notice by 2028-08-31"),
    ("Parking", "20 reserved stalls in the building garage"),
    ("Security deposit", "CAD 184,200 (three months' base rent)"),
    ("Signed for tenant", "Owen Castellano, Chief Operating Officer"),
]
