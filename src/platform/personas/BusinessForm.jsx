"use client";

import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// The business profile: one place for what every part of its solution says
// about it. Used when making a business and on its home page.

export const PROFILE_FIELDS = [
  "about", "offerings", "city", "address", "mapsUrl", "hours", "priceRange",
  "phone", "whatsapp", "email", "website", "bookingUrl", "audience", "voice", "avoid", "themes",
];

const asText = (value) => (Array.isArray(value) ? value.join("\n") : String(value ?? ""));

/** Form values from a saved profile (lists as one item per line). */
export function formValues(business = {}) {
  const profile = business.profile || business;
  const values = { name: business.name || "", type: business.type || "", oneLine: business.oneLine || "" };
  for (const field of PROFILE_FIELDS) values[field] = asText(profile[field]);
  return values;
}

/** What the API takes from the form. */
export function formInput(values) {
  const profile = {};
  for (const field of PROFILE_FIELDS) profile[field] = values[field] ?? "";
  return { name: values.name, type: values.type, oneLine: values.oneLine, profile };
}

function Field({ label, hint, wide, children }) {
  return (
    <label className={`${personaStyles.field} ${wide ? styles.wide : ""}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/**
 * @param {{ values: Record<string, string>, onChange: (values: Record<string, string>) => void, types: any[], showType?: boolean }} props
 */
export default function BusinessForm({ values, onChange, types, showType = true }) {
  const type = types.find((item) => item.id === values.type) || types[types.length - 1];
  const set = (field) => (event) => onChange({ ...values, [field]: event.target.value });
  const input = (field, props = {}) => <input value={values[field] || ""} onChange={set(field)} {...props} />;
  const area = (field, props = {}) => <textarea value={values[field] || ""} onChange={set(field)} {...props} />;

  return (
    <div className={personaStyles.form}>
      <div className={styles.twoCols}>
        <Field label="Business name">{input("name", { placeholder: "Saffron Table", maxLength: 80, required: true })}</Field>
        {showType ? (
          <Field label="Kind of business">
            <select value={values.type} onChange={set("type")}>
              {types.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </Field>
        ) : <span />}
        <Field label="About the business" hint="Two or three sentences. Every post, page and reply starts from this." wide>
          {area("about", { placeholder: type?.example, maxLength: 1200 })}
        </Field>
        <Field label={type?.offeringsLabel || "What you offer"} hint="One per line." wide>
          {area("offerings", { placeholder: type?.offeringsPlaceholder })}
        </Field>
      </div>

      {type?.local !== false ? (
        <>
          <h3 id="persona-contact" className={styles.sectionTitle}>Where and when</h3>
          <div className={styles.twoCols}>
            <Field label="City or area">{input("city", { placeholder: "Koramangala, Bengaluru", maxLength: 80 })}</Field>
            <Field label="Google Maps link" hint="Open the business in Google Maps → Share → Copy link.">{input("mapsUrl", { placeholder: "https://maps.app.goo.gl/…", inputMode: "url" })}</Field>
            <Field label="Address" wide>{input("address", { placeholder: "80 Feet Road, 4th Block, Koramangala", maxLength: 300 })}</Field>
            <Field label="Opening hours">{input("hours", { placeholder: "Every day 11am–11pm", maxLength: 400 })}</Field>
            <Field label="Price range">{input("priceRange", { placeholder: "₹300 for two", maxLength: 80 })}</Field>
          </div>
        </>
      ) : <span id="persona-contact" />}

      <h3 className={styles.sectionTitle}>How {type?.words?.people || "customers"} reach you</h3>
      <div className={styles.twoCols}>
        <Field label="Phone">{input("phone", { placeholder: "+91 98450 12345", inputMode: "tel" })}</Field>
        <Field label="WhatsApp">{input("whatsapp", { placeholder: "+91 98450 12345", inputMode: "tel" })}</Field>
        <Field label="Email">{input("email", { placeholder: "hello@saffrontable.in", inputMode: "email" })}</Field>
        <Field label="Website">{input("website", { placeholder: "saffrontable.in", inputMode: "url" })}</Field>
        <Field label="Booking or order link" wide>{input("bookingUrl", { placeholder: "https://…", inputMode: "url" })}</Field>
      </div>

      <h3 className={styles.sectionTitle}>How the business sounds</h3>
      <div className={styles.twoCols}>
        <Field label="Customers" wide>{area("audience", { maxLength: 400 })}</Field>
        <Field label="Voice" wide>{area("voice", { maxLength: 400 })}</Field>
        <Field label="Never say or do" wide>{area("avoid", { maxLength: 600 })}</Field>
        <Field label="What posts are about" hint="One theme per line. Posts rotate through them." wide>{area("themes")}</Field>
      </div>
    </div>
  );
}
