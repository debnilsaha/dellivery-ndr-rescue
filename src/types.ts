export type Lang = 'en' | 'hi' | 'hinglish' | 'ta';
export type Slot = 'morning' | 'afternoon' | 'evening';
export type Action = 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out';

export interface Ndr {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: { line1: string; landmark?: string | null; city: string; pincode: string };
  items: { sku: string; name: string; qty: number }[];
  status?: string;
}

export interface Shipment {
  awb: string;
  status: string;
  payment_mode: string;
  payment_link?: string | null;
  address: Ndr['address'];
  next_attempt: { date: string; slot: Slot } | null;
  opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[];
}

export interface AddressDraft {
  line1?: string;
  landmark?: string | null; // null = customer said there is none
  city?: string;
  pincode?: string;
}

/** What the customer has asked for so far. Nothing here is written until they confirm it. */
export interface Draft {
  date?: string;
  slot?: Slot;
  note?: string;
  address?: AddressDraft;
  prepaid?: boolean;
  rto?: string;
}

export type Stage = 'open' | 'want' | 'slot' | 'address' | 'confirm' | 'done';

export interface AgentState {
  stage: Stage;
  draft: Draft;
  unknowns: number;
  /** Which address part we asked for last. While set, messages may hold address text and never reach the LLM. */
  awaiting?: 'address' | 'house' | 'landmark' | 'pincode';
  askedHouse?: boolean;
  pincodeRejects?: number;
  booked?: { date: string; slot: Slot } | null;
  bookings: number;
  addressDone?: boolean;
  prepaidDone?: boolean;
  rtoDone?: boolean;
}

export type Status = 'active' | 'resolved' | 'needs_ops' | 'human' | 'closed' | 'opted_out';

export interface BrandConfig {
  brand: string;
  tone: 'friendly' | 'formal';
  allowed_actions: ('reattempt' | 'address_update' | 'prepaid' | 'rto')[];
  languages: Lang[];
}
