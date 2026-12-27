import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { portalApi, type PortalOnboardingBusiness } from "../../api";
import { usePortalSession } from "../../session-context";
import { AuthSplitShell } from "../../components/auth/AuthSplitShell";
import "./auth.css";

type BusinessForm = {
  legalName: string;
  tradingName: string;
  country: string;
  businessType: PortalOnboardingBusiness["businessType"] | "";
  industry: string;
};

const emptyForm: BusinessForm = {
  legalName: "",
  tradingName: "",
  country: "",
  businessType: "",
  industry: "",
};

export default function OnboardingPage() {
  const session = usePortalSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(emptyForm);
  const [logoutError, setLogoutError] = useState("");
  const businessQuery = useQuery({
    queryKey: ["portal-onboarding-business"],
    queryFn: portalApi.getOnboardingBusiness,
    retry: false,
  });
  const submitMutation = useMutation({
    mutationFn: (details: BusinessForm & {
      businessType: PortalOnboardingBusiness["businessType"];
    }) =>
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
      <AuthSplitShell ariaLabel="Loading SmartPay onboarding">
        <p className="sp-auth-subtitle" role="status">
          Loading your onboarding details…
        </p>
      </AuthSplitShell>
    );
  }

  const savedBusiness = businessQuery.data?.business;
  return (
    <AuthSplitShell ariaLabel="SmartPay business onboarding">
      <p className="sp-auth-eyebrow">Business Onboarding</p>
      <h1>Tell us about your business</h1>
      <p className="sp-auth-subtitle">
        Signed in as <strong>{session.user.email}</strong>. Complete your profile to unlock live
        SmartPay verification and settlement controls.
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
      {logoutError && <div className="auth-notice auth-notice-error" role="alert">{logoutError}</div>}

      {savedBusiness ? (
        <div className="auth-notice auth-notice-success" role="status">
          <strong>Details saved — {savedBusiness.kybStatus.replaceAll("_", " ").toLowerCase()}</strong>
          <p>{savedBusiness.legalName}{savedBusiness.country ? ` · ${savedBusiness.country}` : ""}</p>
          <p>Your business remains inactive until verification is approved.</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="mt-5">
          <div className="auth-field">
            <label htmlFor="onboarding-legal-name">Legal business name</label>
            <input
              id="onboarding-legal-name"
              required
              maxLength={200}
              autoComplete="organization"
              value={form.legalName}
              onChange={(event) => setForm({ ...form, legalName: event.target.value })}
            />
          </div>
          <div className="auth-field">
            <label htmlFor="onboarding-trading-name">Trading name (optional)</label>
            <input
              id="onboarding-trading-name"
              maxLength={200}
              value={form.tradingName}
              onChange={(event) => setForm({ ...form, tradingName: event.target.value })}
            />
          </div>
          <div className="auth-field">
            <label htmlFor="onboarding-country">Country (2-letter code)</label>
            <input
              id="onboarding-country"
              required
              minLength={2}
              maxLength={2}
              autoComplete="country"
              placeholder="e.g. GH, NG, US, GB"
              value={form.country}
              onChange={(event) =>
                setForm({ ...form, country: event.target.value.toUpperCase() })
              }
            />
          </div>
          <div className="auth-field">
            <label htmlFor="onboarding-business-type">Business type</label>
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
              <option value="">Select your business type</option>
              <option value="registered_company">Registered company</option>
              <option value="sole_proprietor">Sole proprietor</option>
              <option value="freelancer">Freelancer</option>
              <option value="partnership">Partnership</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="auth-field">
            <label htmlFor="onboarding-industry">Industry (optional)</label>
            <input
              id="onboarding-industry"
              maxLength={100}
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
            {submitMutation.isPending ? "Saving…" : "Save business details"}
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
