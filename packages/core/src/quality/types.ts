/**
 * Quality-escape domain: a customer (OEM plant) reports nonconforming parts
 * from a supplier. Plain data shared by the Forge app, Rovo actions and tests.
 * Instants are ISO-8601 strings; civil dates are `YYYY-MM-DD`.
 */

export type DefectCode =
  | 'crack'
  | 'burr'
  | 'dimensional'
  | 'missing_feature'
  | 'weld'
  | 'thread'
  | 'corrosion'
  | 'contamination'
  | 'mixed_parts'
  | 'label'
  | 'cosmetic'
  | 'porosity'
  | 'other';

export interface QPart {
  /** Supplier part number, e.g. `7741-B`. */
  partNo: string;
  name: string;
  /** The customer's own part numbers, by customer id, e.g. `{ halden: 'HM-55102-A' }`. */
  customerPartNos?: Record<string, string>;
  line?: string;
  tool?: string;
  /** Part carries a safety / special characteristic. */
  safety?: boolean;
  /** Our cost of one part, for the cost of poor quality. */
  unitCost?: number;
}

export type LotStatus = 'released' | 'on_hold' | 'scrapped';

export interface QLot {
  lotNo: string;
  partNo: string;
  line: string;
  tool?: string;
  /** Production start instant. */
  producedAt: string;
  qty: number;
  /** Raw-material lots consumed (coil, heat, resin batch). Shared material links lots across parts. */
  materialLots?: string[];
  status?: LotStatus;
}

export type ShipmentStatus = 'in_transit' | 'delivered';

export interface QShipment {
  /** Advance shipping notice number. */
  asn: string;
  lotNo: string;
  qty: number;
  customerId: string;
  plant: string;
  shippedAt: string;
  status: ShipmentStatus;
  eta?: string;
}

export interface QStock {
  location: string;
  lotNo: string;
  qty: number;
}

/** Customer-specific requirements for a quality escape. */
export interface Csr {
  /** Containment (D3) must be confirmed within N clock hours of notification. */
  containmentHours: number;
  /** Interim 8D (through D4/D5) within N working days. */
  interimWorkingDays: number;
  /** Final 8D (D8 closure) within N calendar days. */
  finalDays: number;
  /** Scorecard PPM bands: ≤ green is green, ≤ yellow is yellow, above is red. */
  ppmGreenMax: number;
  ppmYellowMax: number;
  /** Rolling window for the PPM scorecard, days. */
  ppmWindowDays: number;
  /** Administration fee the customer charges per complaint. */
  complaintFee?: number;
  /** What the customer charges per minute their line stops because of us. */
  lineStopCostPerMinute?: number;
}

export interface QCustomer {
  id: string;
  name: string;
  /** Other names people use, e.g. a short name or the JSM organization name. */
  aliases?: string[];
  plants: string[];
  /** Email domains used by the customer's people, e.g. `haldenmotor.example`. */
  emailDomains: string[];
  csr: Csr;
}

export interface QEscape {
  id: string;
  customerId: string;
  plant?: string;
  partNo: string;
  lotNos: string[];
  defect: DefectCode;
  /** Nonconforming parts the customer reported. */
  defectQty?: number;
  reportedAt: string;
  line?: string;
  issueKey?: string;
  /** Milestones met. */
  containedAt?: string;
  interimAt?: string;
  closedAt?: string;
}

export interface WorkCalendar {
  /** Non-working civil dates (plant holidays). */
  holidays: string[];
  /** Working weekdays, 0 = Sunday … 6 = Saturday. Default Mon–Fri. */
  workdays?: number[];
  /** IANA timezone of the supplier plant. */
  timeZone: string;
}
