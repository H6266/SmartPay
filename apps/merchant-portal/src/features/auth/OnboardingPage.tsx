import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Globe } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { portalApi, type PortalOnboardingBusiness } from "../../api";
import { usePortalSession } from "../../session-context";
import { AuthSplitShell } from "../../components/auth/AuthSplitShell";
import { SUPPORTED_COUNTRIES } from "./SignupPage";
import "./auth.css";

const ONBOARDING_COUNTRY_KEY = "smartpay_signup_country";

type BusinessForm = {
  legalName: string;
  tradingName: string;
  country: string;
  businessType: PortalOnboardingBusiness["businessType"] | "";
  industry: string;
};

function getInitialCountry(): string {
  try {
    const saved = sessionStorage.getItem(ONBOARDING_COUNTRY_KEY);
    if (saved && /^[A-Z]{2}$/.test(saved)) return saved;
  } catch {
    // Ignore storage errors.
  }
  return "GH";
}

export default function OnboardingPage() {
  const session = usePortalSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<BusinessForm>(() => ({
    legalName: "",
    tradingName: "",
    country: getInitialCountry(),
    businessType: "",
    industry: "",
  }));
  const [logoutError, setLogoutError] = useState("");

  const businessQuery = useQuery({
    queryKey: ["portal-onboarding-business"],
    queryFn: portalApi.getOnboardingBusiness,
    retry: false,
  });

  const submitMutation = useMutation({
    mutationFn: (
      details: BusinessForm & {
        businessType: PortalOnboardingBusiness["businessType"];
      }
    ) =>
      portalApi.submitOnboardingBusiness(
        {
          legalName: details.legalName,
          tradingName: details.tradingName || null,
          country: details.country,
          businessType: details.businessType,
          industry: details.industry || null,
        },
        session.csrfToken
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["portal-onboarding-business"] });
    },
  });

  useEffect(() => {
    const saved = businessQuery.data?.business;
    if (saved) {
      setForm({
        legalName: saved.legalName,
        tradingName: saved.tradingName ?? "",
        country: saved.country,
        businessType: saved.businessType,
        industry: saved.industry ?? "",
      });
    }
  }, [businessQuery.data]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.businessType) return;
    submitMutation.mutate({ ...form, businessType: form.businessType });
  };

  const handleLogout = async () => {
    try {
      await portalApi.logout(session.csrfToken);
      queryClient.clear();
      navigate("/login", { replace: true });
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "Could not end your session.");
    }
  };

  if (businessQuery.isPending) {
    return (
      <AuthSplitShell ariaLabel="Loading SmartPay onboarding" activeStep={2}>
        <p className="sp-auth-subtitle" role="status">
          Loading your onboarding details…
        </p>
      </AuthSplitShell>
    );
  }

  const savedBusiness = businessQuery.data?.business;
  return (
    <AuthSplitShell
      ariaLabel="SmartPay business onboarding"
      activeStep={savedBusiness ? 3 : 2}
      kicker="Almost Ready"
      headline={
        <>
          Verify once, transact <span>worldwide.</span>
        </>
      }
      description="Complete your business profile and proceed to live ID scanning and selfie verification to unlock full payment limits."
    >
      <div className="sp-step-strip" aria-label="Onboarding progress">
        <span>
          <strong>Step {savedBusiness ? "3" : "2"} of 3</strong> ·{" "}
          {savedBusiness ? "Ready for verification" : "Business profile"}
        </span>
        <div className="sp-step-bar-track" aria-hidden="true">
          <div
            className="sp-step-bar-fill"
            style={{ transform: savedBusiness ? "scaleX(0.85)" : "scaleX(0.66)" }}
          />
        </div>
      </div>

      <h1>{savedBusiness ? "Profile saved" : "Tell us about your business"}</h1>
      <p className="sp-auth-subtitle">
        Signed in as <strong>{session.user.email}</strong>. Your business details help match your
        identity documents during verification.
      </p>

      {businessQuery.isError && (
        <div className="auth-notice auth-notice-error" role="alert">
          {businessQuery.error instanceof Error
            ? businessQuery.error.message
            : "We could not load your onboarding details."}{" "}
          <button type="button" className="auth-link" onClick={() => void businessQuery.refetch()}>
            Try again
          </button>
        </div>
      )}
      {submitMutation.isError && (
        <div className="auth-notice auth-notice-error" role="alert">
          {submitMutation.error instanceof Error
            ? submitMutation.error.message
            : "Your business details could not be saved."}
        </div>
      )}
      {logoutError && (
        <div className="auth-notice auth-notice-error" role="alert">
          {logoutError}
        </div>
      )}

      {savedBusiness ? (
        <div className="mt-5 space-y-4">
          <div className="auth-notice auth-notice-success" role="status">
            <div className="flex items-start gap-2">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              <div>
                <strong>
                  {savedBusiness.legalName}
                  {savedBusiness.country ? ` · ${savedBusiness.country}` : ""}
                </strong>
                <p className="mt-1 capitalize">
                  Status: {savedBusiness.kybStatus.replaceAll("_", " ").toLowerCase()}
                </p>
              </div>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Next, complete live ID document capture and selfie verification. Your account remains
            limited until compliance review approves your submission.
          </p>
          <Link to="/identity" className="auth-button auth-button-link">
            Continue to live verification <ArrowRight size={16} />
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="mt-5">
          <div className="auth-field">
            <label htmlFor="onboarding-legal-name">Legal business or account name</label>
            <input
              id="onboarding-legal-name"
              required
              maxLength={200}
              autoComplete="organization"
              placeholder="e.g. Meridian Global Ltd"
              value={form.legalName}
              onChange={(event) => setForm({ ...form, legalName: event.target.value })}
            />
          </div>
          <div className="auth-field">
            <label htmlFor="onboarding-trading-name">Trading name (optional)</label>
            <input
              id="onboarding-trading-name"
              maxLength={200}
              placeholder="Brand name shown to customers"
              value={form.tradingName}
              onChange={(event) => setForm({ ...form, tradingName: event.target.value })}
            />
          </div>
          <div className="auth-field has-icon">
            <label htmlFor="onboarding-country">Operating country</label>
            <Globe className="auth-field-icon" aria-hidden="true" />
            <select
              id="onboarding-country"
              required
              value={form.country}
              onChange={(event) => setForm({ ...form, country: event.target.value })}
            >
              {SUPPORTED_COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>
          <div className="auth-field">
            <label htmlFor="onboarding-business-type">Account / business type</label>
            <select
              id="onboarding-business-type"
              required
              value={form.businessType}
              onChange={(event) =>
                setForm({
                  ...form,
                  businessType: event.target.value as BusinessForm["businessType"],
                })
              }
            >
              <option value="">Select your account type</option>
              <option value="registered_company">Registered company</option>
              <option value="sole_proprietor">Sole proprietor</option>
              <option value="freelancer">Freelancer / remote earner</option>
              <option value="partnership">Partnership</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="auth-field">
            <label htmlFor="onboarding-industry">Industry (optional)</label>
            <input
              id="onboarding-industry"
              maxLength={100}
              placeholder="e.g. Software, E-commerce, Consulting"
              value={form.industry}
              onChange={(event) => setForm({ ...form, industry: event.target.value })}
            />
          </div>
          <button
            type="submit"
            className="auth-button"
            disabled={
              !form.legalName.trim() ||
              !/^[A-Z]{2}$/.test(form.country) ||
              !form.businessType ||
              submitMutation.isPending ||
              businessQuery.isError
            }
          >
            {submitMutation.isPending ? (
              <>
                <span className="auth-spinner" aria-hidden="true" />
                Saving…
              </>
            ) : (
              <>
                Save &amp; continue to KYC <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>
      )}
      <p className="auth-footer">
        <button type="button" className="auth-link" onClick={() => void handleLogout()}>
          Sign out
        </button>
      </p>
    </AuthSplitShell>
  );
}
