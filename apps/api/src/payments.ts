import { config } from './config.js';

export type CheckoutRequest = { saleId: string; invoiceNumber: string; amountMinor: number; customerEmail?: string; description: string };
export type CheckoutResult = { provider: string; providerReference: string; checkoutUrl: string };
export type PaymentVerification = { paid: boolean; providerStatus: string };

const requireOk = async (response: globalThis.Response) => {
  const body = await response.json() as Record<string, any>;
  if (!response.ok) throw new Error(body.error?.message ?? body.message ?? 'The payment provider rejected checkout initialization.');
  return body;
};

export const createStripeCheckout = async (input: CheckoutRequest): Promise<CheckoutResult> => {
  if (!config.STRIPE_SECRET_KEY) throw new Error('Stripe is not configured. Add STRIPE_SECRET_KEY to apps/api/.env.');
  const form = new URLSearchParams({ mode: 'payment', success_url: `${config.WEB_ORIGIN}/sales?payment=success&sale=${input.saleId}`, cancel_url: `${config.WEB_ORIGIN}/sales?payment=cancelled&sale=${input.saleId}`, 'line_items[0][price_data][currency]': 'php', 'line_items[0][price_data][unit_amount]': String(input.amountMinor), 'line_items[0][price_data][product_data][name]': input.description, 'line_items[0][quantity]': '1', 'metadata[saleId]': input.saleId, 'metadata[invoiceNumber]': input.invoiceNumber });
  if (input.customerEmail) form.set('customer_email', input.customerEmail);
  const body = await requireOk(await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { authorization: `Bearer ${config.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form }));
  return { provider: 'STRIPE', providerReference: String(body.id), checkoutUrl: String(body.url) };
};

export const createPayMongoCheckout = async (input: CheckoutRequest): Promise<CheckoutResult> => {
  if (!config.PAYMONGO_SECRET_KEY) throw new Error('GCash is not configured. Add PAYMONGO_SECRET_KEY to apps/api/.env.');
  const payload = { data: { attributes: { billing: input.customerEmail ? { email: input.customerEmail } : undefined, cancel_url: `${config.WEB_ORIGIN}/sales?payment=cancelled&sale=${input.saleId}`, success_url: `${config.WEB_ORIGIN}/sales?payment=success&sale=${input.saleId}`, description: input.description, line_items: [{ currency: 'PHP', amount: input.amountMinor, name: input.description, quantity: 1 }], payment_method_types: ['gcash'], send_email_receipt: Boolean(input.customerEmail), show_description: true, show_line_items: true, metadata: { saleId: input.saleId, invoiceNumber: input.invoiceNumber } } } };
  const body = await requireOk(await fetch('https://api.paymongo.com/v1/checkout_sessions', { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${config.PAYMONGO_SECRET_KEY}:`).toString('base64')}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) }));
  return { provider: 'PAYMONGO', providerReference: String(body.data.id), checkoutUrl: String(body.data.attributes.checkout_url) };
};

export const createPayPalCheckout = async (input: CheckoutRequest): Promise<CheckoutResult> => {
  if (!config.PAYPAL_CLIENT_ID || !config.PAYPAL_CLIENT_SECRET) throw new Error('PayPal is not configured. Add PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET to apps/api/.env.');
  const base = config.PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const tokenBody = await requireOk(await fetch(`${base}/v1/oauth2/token`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${config.PAYPAL_CLIENT_ID}:${config.PAYPAL_CLIENT_SECRET}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' }));
  const body = await requireOk(await fetch(`${base}/v2/checkout/orders`, { method: 'POST', headers: { authorization: `Bearer ${String(tokenBody.access_token)}`, 'content-type': 'application/json', 'paypal-request-id': input.saleId }, body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ reference_id: input.saleId, invoice_id: input.invoiceNumber, description: input.description, amount: { currency_code: 'PHP', value: (input.amountMinor / 100).toFixed(2) } }], payment_source: { paypal: { experience_context: { return_url: `${config.WEB_ORIGIN}/sales?payment=success&sale=${input.saleId}`, cancel_url: `${config.WEB_ORIGIN}/sales?payment=cancelled&sale=${input.saleId}` } } } }) }));
  const approval = (body.links as Array<{rel:string;href:string}> | undefined)?.find(link => link.rel === 'payer-action' || link.rel === 'approve');
  if (!approval) throw new Error('PayPal did not provide an approval URL.');
  return { provider: 'PAYPAL', providerReference: String(body.id), checkoutUrl: approval.href };
};

export const verifyHostedPayment = async (provider:string, providerReference:string):Promise<PaymentVerification> => {
  if(provider==='STRIPE'){
    if(!config.STRIPE_SECRET_KEY) throw new Error('Stripe is not configured.');
    const body=await requireOk(await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(providerReference)}`,{headers:{authorization:`Bearer ${config.STRIPE_SECRET_KEY}`}}));
    return {paid:body.payment_status==='paid',providerStatus:String(body.payment_status??body.status??'unknown')};
  }
  if(provider==='PAYMONGO'){
    if(!config.PAYMONGO_SECRET_KEY) throw new Error('PayMongo is not configured.');
    const authorization=`Basic ${Buffer.from(`${config.PAYMONGO_SECRET_KEY}:`).toString('base64')}`;
    const checkout=await requireOk(await fetch(`https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(providerReference)}`,{headers:{authorization}}));
    const intentId=checkout.data?.attributes?.payment_intent?.id ?? checkout.data?.attributes?.payment_intent;
    if(!intentId)return {paid:false,providerStatus:String(checkout.data?.attributes?.status??'pending')};
    const intent=await requireOk(await fetch(`https://api.paymongo.com/v1/payment_intents/${encodeURIComponent(String(intentId))}`,{headers:{authorization}}));
    const status=String(intent.data?.attributes?.status??'pending');return {paid:status==='succeeded',providerStatus:status};
  }
  return {paid:false,providerStatus:'manual_confirmation_required'};
};
