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
  hours?: Hours; // "between 5 and 7 pm": passed on to the courier as a wish
  note?: string;
  address?: AddressDraft;
  sameAddress?: boolean; // we talked about another address, but it stays the one in the order
  prepaid?: boolean;
  rto?: string;
  noDiscount?: boolean; // "20% off or send it back": the return is their second choice
}

export type Hours = [from: number | null, to: number | null];
export type AddressPart = 'address' | 'house' | 'landmark' | 'pincode';
export type Stage = 'open' | 'want' | 'slot' | 'address' | 'confirm' | 'done';

export interface AgentState {
  stage: Stage;
  draft: Draft;
  unknowns: number;
  /** Which address part we asked for last. */
  awaiting?: AddressPart;
  asked?: Partial<Record<AddressPart, number>>; // how often, so that we never ask in circles
  pincodeRejects?: number;
  /** A person has this chat now. The agent only acts again on a clear new wish. */
  handed?: boolean;
  /** Why a person must look at this chat, even if the parcel is booked. */
  flag?: string;
  disputed?: boolean; // the customer says nobody came
  link?: string; // payment link
  shown?: { text: string; times: number }; // the question we asked last, and how often in a row
  refusedMoney?: number; // how often we said that we cannot give a discount or refund
  readBacks?: number; // how often we asked "is this correct?" since the last yes
  booked?: { date: string; slot: Slot } | null;
  bookings: number;
  addressDone?: boolean;
  address?: Ndr['address']; // the address we wrote last: from then on it is the one on file
  prepaidDone?: boolean;
  rtoDone?: boolean;
}

export type Status = 'active' | 'resolved' | 'needs_ops' | 'human' | 'closed' | 'opted_out';

export interface BrandConfig {
  brand: string;
  tone: 'friendly' | 'formal';
  allowed_actions: ('reattempt' | 'address_update' | 'prepaid' | 'rto' | 'voice_call')[];
  languages: Lang[];
}
