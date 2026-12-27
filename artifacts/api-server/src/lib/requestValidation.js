'use strict';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const { validateWidgetSessionInput } = require('./widgetSession');

function validateLoginInput(body) {
  const email =
    typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!email || !password)
    return { ok: false, error: 'email and password are required' };
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'email must be valid' };
  return { ok: true, value: { email, password } };
}

function validateTenantProvisionInput(body) {
  const companyName =
    typeof body?.company_name === 'string' ? body.company_name.trim() : '';
  const adminName =
    typeof body?.admin_name === 'string' ? body.admin_name.trim() : '';
  const adminEmail =
    typeof body?.admin_email === 'string'
      ? body.admin_email.trim().toLowerCase()
      : '';
  const adminPassword =
    typeof body?.admin_password === 'string' ? body.admin_password : '';
  if (!companyName) return { ok: false, error: 'company_name is required' };
  if (!adminName) return { ok: false, error: 'admin_name is required' };
  if (!EMAIL_RE.test(adminEmail))
    return { ok: false, error: 'admin_email must be valid' };
  if (adminPassword.length < 12) {
    return {
      ok: false,
      error: 'admin_password must be at least 12 characters',
    };
  }
  return {
    ok: true,
    value: { companyName, adminName, adminEmail, adminPassword },
  };
}

const text = (value, max) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

function validateSignupInput(body) {
  const companyName = text(body?.companyName, 200);
  const adminName = text(body?.adminName, 120);
  const adminEmail = text(body?.adminEmail, 254).toLowerCase();
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!companyName || !adminName || !adminEmail || !password)
    return {
      ok: false,
      error: 'companyName, adminName, adminEmail, and password are required',
    };
  if (!EMAIL_RE.test(adminEmail))
    return { ok: false, error: 'Enter a valid email address' };
  if (password.length < 8)
    return { ok: false, error: 'Password must be at least 8 characters' };
  return { ok: true, value: { companyName, adminName, adminEmail, password } };
}

function validateContactInput(body) {
  const name = text(body?.name, 200);
  const email = text(body?.email, 254).toLowerCase();
  const company = text(body?.company, 200);
  const message = text(body?.message, 5000);
  if (!name || !email || !message)
    return { ok: false, error: 'name, email and message are required' };
  if (!EMAIL_RE.test(email))
    return { ok: false, error: 'Enter a valid email address' };
  return { ok: true, value: { name, email, company, message } };
}

module.exports = {
  EMAIL_RE,
  validateSignupInput,
  validateContactInput,
  validateLoginInput,
  validateTenantProvisionInput,
  validateWidgetSessionInput,
};
