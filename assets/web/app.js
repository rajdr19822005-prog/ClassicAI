// Public publishable key only. Never place service-role or privileged credentials in browser code.
    const supabaseClient = (window.supabase && window.CLASSICAI_SUPABASE_URL && window.CLASSICAI_SUPABASE_PUBLISHABLE_KEY)
      ? window.supabase.createClient(window.CLASSICAI_SUPABASE_URL, window.CLASSICAI_SUPABASE_PUBLISHABLE_KEY, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
        })
      : null;

    // YOUR ACTIVE LIVE RAZORPAY KEY
    const RAZORPAY_KEY_ID = ""; // Set only after backend-verified checkout is implemented.

    // Safely update optional UI elements so missing hidden/modal elements cannot crash the app.
    function setText(id, value) {
      const element = document.getElementById(id);
      if (element) element.innerText = value == null ? "" : String(value);
    }

    let currentDoctor = null;
    let demoMode = false;
    let sessionCases = []; // Patient data remains in memory only until secure cloud storage is ready.
    let currentStep = 1;
    let selectedRubricsList = [];
    let latestTop5Remedies = [];
    let selectedRemedyComparison = [];
    let basicSubscriptionActive = false;
    let subscriptionCheckPending = false;
    let basicSubscriptionCheckoutEnabled = false;

    // ==================== SECURE LOGIN GATE ====================
    function handleLoginSubmit(e) {
      if (e) e.preventDefault();
      loginAsDoctor();
    }

    function showPasswordSetup(message = "Create a password for your doctor account.") {
      const loginForm = document.getElementById("loginForm");
      const panel = document.getElementById("passwordSetupPanel");
      const status = document.getElementById("passwordSetupStatus");
      if (loginForm) loginForm.classList.add("hidden");
      if (panel) panel.classList.remove("hidden");
      if (status) status.innerText = message;
    }

    async function requestDoctorPasswordReset() {
      const email = document.getElementById("loginRegNo")?.value?.trim().toLowerCase();
      const err = document.getElementById("docAuthError");
      if (err) err.classList.add("hidden");
      if (!supabaseClient) {
        if (err) { err.innerText = "Secure login is not configured."; err.classList.remove("hidden"); }
        return;
      }
      if (!email) {
        if (err) { err.innerText = "Enter the registered doctor email first."; err.classList.remove("hidden"); }
        return;
      }
      const button = document.getElementById("forgotDoctorPassword");
      if (button) { button.disabled = true; button.innerText = "Sending…"; }
      try {
        const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
          redirectTo: "https://classicai.vercel.app"
        });
        if (error) throw error;
        if (err) {
          err.innerText = "If this email belongs to an account, a password setup link has been sent. Open it on this device.";
          err.classList.remove("hidden");
        }
      } catch (_) {
        if (err) { err.innerText = "Could not send the reset email. Check Auth URL configuration and try again later."; err.classList.remove("hidden"); }
      } finally {
        if (button) { button.disabled = false; button.innerText = "Forgot password / Set password"; }
      }
    }

    async function saveDoctorPassword() {
      const password = document.getElementById("newDoctorPassword")?.value ?? "";
      const confirm = document.getElementById("confirmDoctorPassword")?.value ?? "";
      const status = document.getElementById("passwordSetupStatus");
      const button = document.getElementById("saveDoctorPassword");
      if (!supabaseClient) { if (status) status.innerText = "Secure login is not configured."; return; }
      if (password.length < 10) { if (status) status.innerText = "Use at least 10 characters."; return; }
      if (password !== confirm) { if (status) status.innerText = "The passwords do not match."; return; }
      if (button) { button.disabled = true; button.innerText = "Saving…"; }
      try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (!session?.user) throw new Error("This setup link is missing or expired. Request a fresh password setup email.");
        const email = session.user.email;
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;
        await supabaseClient.auth.signOut();
        window.history.replaceState(null, document.title, window.location.pathname);
        document.getElementById("passwordSetupPanel")?.classList.add("hidden");
        document.getElementById("loginForm")?.classList.remove("hidden");
        const emailInput = document.getElementById("loginRegNo");
        if (emailInput && email) emailInput.value = email;
        const loginError = document.getElementById("docAuthError");
        if (loginError) {
          loginError.innerText = "Password created. Sign in with your email and new password.";
          loginError.classList.remove("hidden");
        }
        document.getElementById("loginPin")?.focus();
      } catch (e) {
        if (status) status.innerText = e.message || "Could not save the password. Request a fresh setup email.";
      } finally {
        if (button) { button.disabled = false; button.innerText = "Save password"; }
      }
    }

    function initializeAuthLinkFlow() {
      const hash = window.location.hash || "";
      const params = new URLSearchParams(hash.replace(/^#/, ""));
      const type = params.get("type");
      if (type === "invite" || type === "recovery" || type === "signup") {
        showPasswordSetup(type === "invite" ? "Invitation accepted. Create your password to finish setup." : "Create a new password for your account.");
      }
      if (supabaseClient) {
        supabaseClient.auth.onAuthStateChange((event) => {
          const currentType = new URLSearchParams((window.location.hash || "").replace(/^#/, "")).get("type");
          if (event === "PASSWORD_RECOVERY" || (event === "SIGNED_IN" && (currentType === "invite" || currentType === "recovery" || currentType === "signup"))) {
            showPasswordSetup(currentType === "invite" ? "Invitation accepted. Create your password to finish setup." : "Create a new password for your account.");
          }
        });
      }
    }

    function enterDemoMode() {
      demoMode = true;
      currentDoctor = {
        doctor_name: "Demo Physician",
        clinic_name: "ClassicalAI — Safe Demo",
        reg_no: "DEMO-LOCAL",
        ai_tokens: 1000,
        status: "Demo"
      };
      sessionCases = [];
      const banner = document.getElementById("demoBanner");
      if (banner) banner.classList.remove("hidden");
      const auth = document.getElementById("authModal");
      if (auth) auth.classList.add("hidden");
      launchApp();
    }

    async function loginAsDoctor() {
      const err = document.getElementById("docAuthError");
      const btn = document.getElementById("loginBtn");
      const email = document.getElementById("loginRegNo")?.value?.trim().toLowerCase();
      const password = document.getElementById("loginPin")?.value;
      const showError = (message) => {
        if (err) { err.innerText = message; err.classList.remove("hidden"); }
      };
      if (err) err.classList.add("hidden");
      if (!supabaseClient) {
        showError("सुरक्षित लॉगिन कॉन्फ़िगर नहीं है। Supabase publishable configuration जाँचें।");
        return;
      }
      if (!email || !password) {
        showError("कृपया अपना पंजीकृत ईमेल और पासवर्ड दर्ज करें।");
        return;
      }
      if (btn) { btn.disabled = true; btn.innerText = "Verifying…"; }
      try {
        const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error || !data.user) throw new Error("ईमेल या पासवर्ड सही नहीं है।");
        const { data: doctor, error: profileError } = await supabaseClient
          .from("doctors")
          .select("id, doctor_name, clinic_name, clinic_address, logo_url, reg_no, ai_tokens, status")
          .eq("auth_user_id", data.user.id)
          .eq("status", "Active")
          .maybeSingle();
        if (profileError || !doctor) {
          await supabaseClient.auth.signOut();
          throw new Error("यह Auth खाता किसी Active स्वीकृत डॉक्टर रिकॉर्ड से लिंक नहीं है। ADMIN से लिंक ठीक करवाएँ।");
        }
        currentDoctor = doctor;
        demoMode = false;
        sessionCases = [];
        document.getElementById("demoBanner")?.classList.add("hidden");
        document.getElementById("authModal")?.classList.add("hidden");
        launchApp();
      } catch (e) {
        showError(e.message || "लॉगिन विफल। कृपया दोबारा प्रयास करें।");
      } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-shield-check"></i> Authorize & Enter App'; }
      }
    }

    async function restoreAuthenticatedDoctor() {
      if (!supabaseClient) return;
      const authLinkType = new URLSearchParams((window.location.hash || "").replace(/^#/, "")).get("type");
      if (authLinkType === "invite" || authLinkType === "recovery" || authLinkType === "signup") return;
      try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (!session?.user) return;
        const { data: doctor, error } = await supabaseClient
          .from("doctors")
          .select("id, doctor_name, clinic_name, clinic_address, logo_url, reg_no, ai_tokens, status")
          .eq("auth_user_id", session.user.id)
          .eq("status", "Active")
          .maybeSingle();
        if (error || !doctor) {
          await supabaseClient.auth.signOut();
          return;
        }
        currentDoctor = doctor;
        demoMode = false;
        sessionCases = [];
        document.getElementById("authModal")?.classList.add("hidden");
        launchApp();
      } catch (_) {
        // Keep the authentication gate visible on any profile/session failure.
      }
    }

    function launchApp() {
      // Never manufacture a privileged doctor session on the client.
      if (!currentDoctor || !currentDoctor.reg_no) {
        const err = document.getElementById("docAuthError");
        if (err) {
          err.innerText = "सुरक्षित लॉगिन उपलब्ध नहीं है।";
          err.classList.remove("hidden");
        }
        return;
      }

      setText("headerClinic", currentDoctor.clinic_name || "ClassicalAI_ver_3.0");
      setText("headerDoc", `${currentDoctor.doctor_name} (${currentDoctor.reg_no})`);
      const logo = document.getElementById("headerClinicLogo");
      const logoFallback = document.getElementById("headerClinicLogoFallback");
      if (logo) {
        const safeLogo = /^https?:\/\//i.test(currentDoctor.logo_url || "") ? currentDoctor.logo_url : "";
        logo.src = safeLogo;
        logo.classList.toggle("hidden", !safeLogo);
        if (logoFallback) logoFallback.classList.toggle("hidden", !!safeLogo);
        logo.onerror = () => { logo.classList.add("hidden"); logoFallback?.classList.remove("hidden"); };
      }
      setText("headerTokenCount", currentDoctor.ai_tokens ?? 0);
      populateDoctorProfile();
      setText("walletModalTokens", currentDoctor.ai_tokens ?? 0);

      onDiagnosisChange();

      const d = new Date();
      d.setDate(d.getDate() + 15);
      const fu = document.getElementById("rxFollowup");
      if (fu && !fu.value) fu.value = d.toISOString().split('T')[0];

      if (demoMode) {
        basicSubscriptionActive = true;
        goToStep(1);
      } else {
        void enforceBasicSubscriptionAccess();
      }
    }

    function populateDoctorProfile() {
      const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value || ""; };
      set("profileDoctorName", currentDoctor?.doctor_name);
      set("profileClinicName", currentDoctor?.clinic_name);
      set("profileClinicAddress", currentDoctor?.clinic_address);
      set("profileLogoUrl", currentDoctor?.logo_url);
      const fileInput = document.getElementById("profileLogoFile");
      if (fileInput) fileInput.value = "";
      previewDoctorLogo();
    }

    function previewDoctorLogo() {
      const file = document.getElementById("profileLogoFile")?.files?.[0];
      const url = document.getElementById("profileLogoUrl")?.value?.trim() || "";
      const preview = document.getElementById("profileLogoPreview");
      if (!preview) return;
      if (file && ["image/png", "image/jpeg", "image/webp"].includes(file.type) && file.size <= 2 * 1024 * 1024) {
        if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
        const objectUrl = URL.createObjectURL(file);
        preview.dataset.objectUrl = objectUrl;
        preview.src = objectUrl;
        preview.classList.remove("hidden");
        return;
      }
      if (preview.dataset.objectUrl) {
        URL.revokeObjectURL(preview.dataset.objectUrl);
        delete preview.dataset.objectUrl;
      }
      preview.src = /^https?:\/\//i.test(url) ? url : "";
      preview.classList.toggle("hidden", !preview.src);
    }

    function toggleDoctorProfile() {
      const panel = document.getElementById("doctorProfilePanel");
      if (!panel) return;
      panel.classList.toggle("hidden");
      if (!panel.classList.contains("hidden")) populateDoctorProfile();
    }

    async function saveDoctorProfile() {
      if (!currentDoctor || demoMode || !supabaseClient) { alert("Sign in to an active doctor account to save profile details."); return; }
      const status = document.getElementById("profileSaveStatus");
      const file = document.getElementById("profileLogoFile")?.files?.[0] || null;
      let logoUrl = document.getElementById("profileLogoUrl")?.value?.trim() || "";
      if (file && !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        if (status) status.textContent = "Choose a PNG, JPEG or WebP image.";
        return;
      }
      if (file && file.size > 2 * 1024 * 1024) {
        if (status) status.textContent = "Logo must be 2 MB or smaller.";
        return;
      }
      if (status) status.textContent = file ? "Uploading logo…" : "Saving…";
      try {
        if (file) {
          const { data: { user }, error: userError } = await supabaseClient.auth.getUser();
          if (userError || !user) throw new Error("Your login session has expired. Sign in again.");
          const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
          const objectPath = user.id + "/clinic-logo." + extension;
          const { error: uploadError } = await supabaseClient.storage
            .from("classicai-clinic-logos")
            .upload(objectPath, file, { cacheControl: "3600", contentType: file.type, upsert: true });
          if (uploadError) throw uploadError;
          const { data: publicData } = supabaseClient.storage.from("classicai-clinic-logos").getPublicUrl(objectPath);
          logoUrl = publicData?.publicUrl || "";
          if (!logoUrl) throw new Error("Logo uploaded but its public URL could not be created.");
        }
        const payload = {
          p_doctor_name: document.getElementById("profileDoctorName")?.value?.trim() || "",
          p_clinic_name: document.getElementById("profileClinicName")?.value?.trim() || "",
          p_clinic_address: document.getElementById("profileClinicAddress")?.value?.trim() || "",
          p_logo_url: logoUrl
        };
        if (status) status.textContent = "Saving profile…";
        const { data, error } = await supabaseClient.rpc("update_own_doctor_profile", payload);
        if (error) throw error;
        Object.assign(currentDoctor, data || {});
        setText("headerClinic", currentDoctor.clinic_name || "ClassicalAI_ver_3.0");
        setText("headerDoc", `${currentDoctor.doctor_name} (${currentDoctor.reg_no})`);
        const logo = document.getElementById("headerClinicLogo");
        const fallback = document.getElementById("headerClinicLogoFallback");
        const url = currentDoctor.logo_url || "";
        if (logo) { logo.src = url; logo.classList.toggle("hidden", !url); logo.onerror = () => { logo.classList.add("hidden"); fallback?.classList.remove("hidden"); }; }
        if (fallback) fallback.classList.toggle("hidden", !!url);
        const urlInput = document.getElementById("profileLogoUrl");
        if (urlInput) urlInput.value = url;
        const fileInput = document.getElementById("profileLogoFile");
        if (fileInput) fileInput.value = "";
        previewDoctorLogo();
        if (status) status.textContent = "Profile and clinic logo saved.";
      } catch (error) {
        if (status) status.textContent = error?.message || "Could not save profile.";
      }
    }

        async function logoutApp() {
      currentDoctor = null;
      basicSubscriptionActive = false;
      subscriptionCheckPending = false;
      basicSubscriptionCheckoutEnabled = false;
      demoMode = false;
      sessionCases = [];
      document.getElementById("rechargeModal")?.classList.add("hidden");
      if (supabaseClient) {
        try { await supabaseClient.auth.signOut(); } catch (_) {}
      }
      try { localStorage.removeItem("homoeo_current_doctor"); } catch(e) {}
      const banner = document.getElementById("demoBanner");
      if (banner) banner.classList.add("hidden");
      const auth = document.getElementById("authModal");
      if (auth) auth.classList.remove("hidden");
    }

    async function refreshDoctorBalance() {
      if (demoMode || !currentDoctor || !supabaseClient) {
        alert("लाइव टोकन बैलेंस देखने के लिए सक्रिय डॉक्टर खाते से लॉगिन करें।");
        return;
      }

      const button = document.querySelector('button[onclick="refreshDoctorBalance()"]');
      const icon = document.getElementById("syncBalIcon");
      const originalTitle = button?.title || "Sync Live Tokens";
      if (button) {
        button.disabled = true;
        button.title = "Refreshing live token balance…";
      }
      if (icon) icon.classList.add("fa-spin");

      try {
        const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
        if (sessionError || !session?.user) {
          throw new Error("Your doctor session has expired. Please sign in again.");
        }

        // The doctors_select_own_profile RLS policy limits this read to the
        // authenticated doctor's own active profile. No privileged key is used.
        const { data: doctor, error } = await supabaseClient
          .from("doctors")
          .select("id, ai_tokens, status")
          .eq("auth_user_id", session.user.id)
          .eq("status", "Active")
          .maybeSingle();

        if (error || !doctor || doctor.id !== currentDoctor.id) {
          throw new Error("Could not verify your active doctor profile. Please sign in again or contact the administrator.");
        }

        currentDoctor.ai_tokens = Number(doctor.ai_tokens ?? 0);
        setText("headerTokenCount", currentDoctor.ai_tokens);
        setText("walletModalTokens", currentDoctor.ai_tokens);
        if (button) button.title = "Live token balance updated";
      } catch (error) {
        alert(error?.message || "Could not refresh the token balance. Please try again.");
      } finally {
        if (icon) icon.classList.remove("fa-spin");
        if (button) {
          button.disabled = false;
          if (button.title !== "Live token balance updated") button.title = originalTitle;
        }
      }
    }

    // Escape user-controlled text before inserting it into HTML templates.
    function escapeHTML(value) {
      return String(value ?? "").replace(/[&<>"\']/g, ch => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"' : "&quot;", "\'": "&#39;"
      })[ch]);
    }

    // ==================== NAVIGATION & WORKSPACE ====================
    function goToStep(step) {
      if (currentDoctor && !demoMode && !basicSubscriptionActive) {
        openRechargeModal();
        return;
      }
      currentStep = step;
      for (let i = 1; i <= 8; i++) {
        const view = document.getElementById(`stepView${i}`);
        if (view) view.classList.toggle("hidden", i !== step);
        const btn = document.getElementById(`stepBtn${i}`);
        if (btn) {
          btn.className = (i === step) ? "px-2.5 py-1 rounded step-active shadow" : (i === 5 ? "px-2.5 py-1 rounded text-purple-300 font-bold" : (i === 7 ? "px-2.5 py-1 rounded text-amber-300 font-bold" : "px-2.5 py-1 rounded text-teal-200"));
        }
      }

      const nextBtn = document.getElementById("btnBottomNext");
      if (step === 8) {
        if(nextBtn) nextBtn.classList.add("hidden");
        document.getElementById("btnBottomPrev").className = "w-1/2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold py-2.5 rounded-xl text-xs";
        document.getElementById("btnBottomRecharge").className = "w-1/2 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-bold py-2.5 rounded-xl text-xs";
      } else {
        if(nextBtn) nextBtn.classList.remove("hidden");
        document.getElementById("btnBottomPrev").className = "w-1/3 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold py-2.5 rounded-xl text-xs";
        document.getElementById("btnBottomRecharge").className = "w-1/3 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-bold py-2.5 rounded-xl text-xs";
      }

      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function changeStep(d) {
      const n = currentStep + d;
      if (n >= 1 && n <= 8) goToStep(n);
    }

    function toggleSelectCard(el, rubricText) {
      el.classList.toggle('selected');
      const idx = selectedRubricsList.indexOf(rubricText);
      if (idx >= 0) {
        selectedRubricsList.splice(idx, 1);
      } else {
        selectedRubricsList.push(rubricText);
      }
      updateSelectedRubricsUI();
    }

    function updateSelectedRubricsUI() {
      const container = document.getElementById("selectedRubricsChips");
      const countEl = document.getElementById("totalityCount");
      if (countEl) countEl.innerText = selectedRubricsList.length;

      if (!container) return;
      if (selectedRubricsList.length === 0) {
        container.innerHTML = `<span class="bg-white border px-2 py-0.5 rounded-md text-slate-400">Please select symptoms from earlier pages</span>`;
        return;
      }
      container.innerHTML = selectedRubricsList.map(r => `
        <span class="${r.startsWith('GNM:') ? 'bg-purple-50 border-purple-200 text-purple-900' : 'bg-teal-50 border-teal-200 text-teal-800'} border px-2 py-0.5 rounded-md text-[10px] font-semibold">
          • ${r}
        </span>
      `).join("");
    }

    function setSingleChip(type, val, btn) {
      document.querySelectorAll(`.${type}-chip`).forEach(b => b.classList.remove("chip-active"));
      btn.classList.add("chip-active");
      if (type === 'thermal') document.getElementById("pThermalVal").value = val;
      if (type === 'thirst') document.getElementById("pThirstVal").value = val;
    }

    function onDiagnosisChange() {
      const diagEl = document.getElementById("pDiagnosis");
      if (!diagEl) return;
      const dxKey = diagEl.value;
      // Keep diagnosis selection functional even if the optional disease-card catalogue is unavailable.
      const configs = (typeof diseaseConfigs !== "undefined" && diseaseConfigs) ? diseaseConfigs : {};
      const config = configs[dxKey] || configs.Psychiatry || {
        title: (diagEl.selectedOptions && diagEl.selectedOptions[0]) ? diagEl.selectedOptions[0].text : dxKey,
        cards: []
      };
      const titleEl = document.getElementById("currentDiseaseTitle");
      if (titleEl) titleEl.innerText = config.title || dxKey;

      const container = document.getElementById("dynamicDiseaseCards");      if (!container) return;
      container.innerHTML = "";
      (Array.isArray(config.cards) ? config.cards : []).forEach(c => {
        const isSelected = selectedRubricsList.includes(c.text);
        const card = document.createElement("div");
        card.className = `selectable-card border rounded-xl p-2.5 bg-slate-50 ${isSelected ? 'selected' : ''}`;
        card.onclick = function() { toggleSelectCard(this, c.text); };
        card.innerHTML = `
          <strong class="block text-slate-800 text-[11px] leading-tight">${c.text}</strong>
          <span class="text-[9px] text-teal-700 font-medium block mt-1">${c.desc}</span>
        `;
        container.appendChild(card);
      });
    }

    function generateAIDietRestrictions(primaryRemedy, diagnosisCategory) {
      const pThermal = document.getElementById("pThermalVal").value;
      let dietPlan = `• सामान्य होम्योपैथिक नियम: कच्चा प्याज, कच्चा लहसुन, हींग, कॉफी व कपूर/तीखी गंध वाली वस्तुओं से पूर्ण परहेज रखें। दवा लेने से 20 मिनट पहले व बाद तक कुछ न खाएं-पिएं。\n`;

      if (diagnosisCategory === "Gastrointestinal" || diagnosisCategory === "Male_Sexual") {
        dietPlan += `• पाचन व पौरुष सुरक्षा: लाल मिर्च, खटाई, आचार, मैदा, समोसा, तली-भुनी चीजें व देर रात भारी भोजन से बचें। छाछ, पपीता व पर्याप्त पानी लें。\n`;
      } else if (diagnosisCategory === "Respiratory" || diagnosisCategory === "Headache_Migraine") {
        dietPlan += `• श्वसन व सिरदर्द सुरक्षा: फ्रिज का ठंडा पानी, आइसक्रीम, कोल्ड ड्रिंक्स, केला व दही से बचें। तेज धूप, धूल-धुएं व तेज परफ्यूम से परहेज रखें。\n`;
      } else if (diagnosisCategory === "Dermatology") {
        dietPlan += `• चर्म सुरक्षा: बैंगन, उड़द की दाल, गुड़, अत्यधिक खट्टे फल (नींबू, संतरा) व फास्ट फूड से परहेज करें। रासायनिक साबुन न लगाएं, केवल नारियल तेल का प्रयोग करें。\n`;
      } else if (diagnosisCategory === "Rheumatology") {
        dietPlan += `• वात व जोड़ सुरक्षा: खट्टी चीजें, टमाटर के बीज, अरबी, भिंडी, दालों का अत्यधिक सेवन व ठंडे वातावरण/सीधे एसी की हवा से बचें。\n`;
      } else {
        dietPlan += `• रोग अनुसार परहेज: बाहर का जंक फूड, कोल्ड ड्रिंक्स, रिफाइंड चीनी व अत्यधिक चाय का सेवन सीमित रखें。\n`;
      }

      if (pThermal.includes("Chilly")) {
        dietPlan += `• तासीर निर्देश (Chilly): ठंडी तासीर वाले खाद्य पदार्थों से बचें, गुनगुने पानी का सेवन करें और शरीर को ठंड से बचाएं।`;
      } else if (pThermal.includes("Hot")) {
        dietPlan += `• तासीर निर्देश (Hot): अत्यधिक गर्म मसाले, तली चीजें व धूप में अधिक घूमने से बचें; ताजे फलों व खुली हवा का लाभ लें।`;
      }

      return dietPlan;
    }

    // ADVANCED REPERTORIZATION: SYNTHESIS + VES + GNM + "OTHER SYMPTOMS"
    async function executeAIRepertorization() {
      if (!currentDoctor || !currentDoctor.reg_no || demoMode || !supabaseClient) {
        alert("AI repertorisation requires an authenticated active doctor account. Demo mode is not billable.");
        return;
      }
      if (window.__classicaiRepertorizationRunning) return;
      const thermal = document.getElementById("pThermalVal")?.value || "";
      const thirst = document.getElementById("pThirstVal")?.value || "";
      const diagnosis = document.getElementById("pDiagnosis")?.value || "";
      const vesLevel = document.getElementById("vesLevel")?.value || "";
      const requestStorageKey = "classicai_repertorization_request_" + String(currentDoctor.id);
      const requestFingerprintKey = requestStorageKey + "_fingerprint";
      const requestPayloadKey = requestStorageKey + "_payload";
      const caseDetails = document.getElementById("aiCaseDetails")?.value?.trim() || "";
      const caseFacts = [];
      // Gather every non-identifying clinical entry across the case workflow.
      for (let step = 1; step <= 6; step++) {
        const view = document.getElementById(`stepView${step}`);
        if (!view) continue;
        view.querySelectorAll("input, select, textarea").forEach(field => {
          if (!field.id || ["pName","pPhone","pAge","pGender","aiCaseDetails","rxFollowup"].includes(field.id)) return;
          if (field.id === "pOtherStep5") return; // GNM conflict narratives are not repertory evidence.
          const value = String(field.value || "").trim();
          if (!value) return;
          const label = view.querySelector(`label[for="${field.id}"]`)?.textContent?.trim() ||
            field.closest("label")?.textContent?.trim() || field.id;
          caseFacts.push(`${label}: ${value}`);
        });
      }
      const selectedRubricFacts = Array.isArray(selectedRubricsList)
        ? selectedRubricsList.filter(item => typeof item === "string" && !item.startsWith("GNM:")).map(item => "Selected symptom: " + item)
        : [];
      const approvedTerms = typeof window.getClassicAIApprovedNoteTerms === "function"
        ? window.getClassicAIApprovedNoteTerms() : [];
      const followupAnswers = [];
      document.querySelectorAll("#aiQuestionsList [data-followup-check]:checked").forEach(check => {
        const answer = document.querySelector(`[data-followup-answer="${check.dataset.followupCheck}"]`)?.value?.trim() || "";
        followupAnswers.push(`Selected follow-up question (not a patient fact): ${check.dataset.questionText}. Patient answer: ${answer || "not yet provided"}`);
      });
      const caseNarrative = [caseDetails, ...caseFacts, ...selectedRubricFacts, ...approvedTerms, ...followupAnswers].filter(Boolean).join("\n").slice(0, 7000);
      const requestPayload = JSON.stringify({
        diagnosis, age: document.getElementById("pAge")?.value || "",
        gender: document.getElementById("pGender")?.value || "",
        narrative: caseNarrative, thermal, thirst, vesLevel,
        selectedFollowupAnswers: followupAnswers
      });
      let requestFingerprint = "";
      try {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(requestPayload));
        requestFingerprint = Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
      } catch (_) {}
      let requestId = "";
      let storedFingerprint = "";
      let storedPayload = "";
      try {
        requestId = sessionStorage.getItem(requestStorageKey) || "";
        storedFingerprint = sessionStorage.getItem(requestFingerprintKey) || "";
        storedPayload = sessionStorage.getItem(requestPayloadKey) || "";
      } catch (_) {}
      const samePendingPayload = requestFingerprint
        ? storedFingerprint === requestFingerprint
        : storedPayload === requestPayload;
      if (!samePendingPayload) {
        requestId = "";
        window.__classicaiPendingRepertorizationRequestId = "";
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        requestId = samePendingPayload ? (window.__classicaiPendingRepertorizationRequestId || "") : "";
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) requestId = crypto.randomUUID();
      window.__classicaiPendingRepertorizationRequestId = requestId;
      try {
        sessionStorage.setItem(requestStorageKey, requestId);
        sessionStorage.setItem(requestPayloadKey, requestPayload);
        if (requestFingerprint) sessionStorage.setItem(requestFingerprintKey, requestFingerprint);
        else sessionStorage.removeItem(requestFingerprintKey);
      } catch (_) {}

      const button = document.querySelector('[onclick="executeAIRepertorization()"]');
      window.__classicaiRepertorizationRunning = true;
      if (button) {
        button.disabled = true;
        button.dataset.originalLabel = button.innerHTML;
        button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> AI analysing case…';
      }

      try {
        const { data, error } = await supabaseClient.functions.invoke("ai-repertorize", {
          body: {
            request_id: requestId,
            diagnosis_category: diagnosis,
            case_age: document.getElementById("pAge")?.value || "",
            case_gender: document.getElementById("pGender")?.value || "",
            case_narrative: caseNarrative,
            thermal,
            thirst,
            ves_level: vesLevel
          }
        });
        if (error || !data?.success || !Array.isArray(data.top_remedies)) {
          let message = data?.error || error?.message || "AI repertorisation failed.";
          if (data?.code === "SUBSCRIPTION_REQUIRED") {
            basicSubscriptionActive = false;
            openRechargeModal();
          }
          try {
            const response = error?.context;
            if (response && typeof response.clone === "function") {
              const failure = await response.clone().json();
              message = failure?.error || message;
            }
          } catch (_) {}
          throw new Error(message);
        }

        currentDoctor.ai_tokens = Number(data.balance);
        setText("headerTokenCount", currentDoctor.ai_tokens);
        setText("walletModalTokens", currentDoctor.ai_tokens);
        window.__classicaiPendingRepertorizationRequestId = "";
        try { sessionStorage.removeItem(requestStorageKey); sessionStorage.removeItem(requestFingerprintKey); } catch (_) {}

        const missing = Array.isArray(data.missing_questions) ? data.missing_questions : [];
        const qBox = document.getElementById("aiSuggestedQuestionsBox");
        const qList = document.getElementById("aiQuestionsList");
        if (qList) {
          qList.replaceChildren();
          const summary = document.createElement("p");
          summary.className = "text-[11px] text-amber-950 whitespace-pre-wrap";
          summary.textContent = data.summary || "Analysis completed.";
          qList.append(summary);
          missing.forEach((question, index) => {
            const row = document.createElement("label");
            row.className = "block rounded-lg bg-white/80 border border-amber-200 p-2 space-y-1";
            const top = document.createElement("span");
            top.className = "flex gap-2 items-start font-semibold";
            const check = document.createElement("input");
            check.type = "checkbox"; check.dataset.followupCheck = String(index);
            check.dataset.questionText = String(question); check.className = "mt-0.5";
            const text = document.createElement("span"); text.textContent = String(question);
            top.append(check, text);
            const answer = document.createElement("input");
            answer.type = "text"; answer.maxLength = 500;
            answer.placeholder = "Enter patient's answer (optional)";
            answer.dataset.followupAnswer = String(index);
            answer.className = "w-full border rounded-md p-1.5 text-[10px]";
            answer.addEventListener("focus", () => { check.checked = true; });
            row.append(top, answer); qList.append(row);
          });
        }
        qBox?.classList.toggle("hidden", missing.length === 0);
        const warning = document.getElementById("aiCompletenessWarning");
        if (warning) {
          warning.textContent = data.completeness_warning || "Case completeness has not been independently validated. Review missing information and contradictions before clinical interpretation.";
          warning.classList.remove("hidden");
        }
        const rubricBox = document.getElementById("aiRubricSuggestionsBox");
        const rubricList = document.getElementById("aiRubricSuggestionsList");
        const rubrics = Array.isArray(data.rubric_suggestions) ? data.rubric_suggestions : [];
        if (rubricList) {
          rubricList.replaceChildren();
          rubrics.forEach(item => { const li = document.createElement("li"); li.textContent = String(item); rubricList.append(li); });
        }
        rubricBox?.classList.toggle("hidden", rubrics.length === 0);

        latestTop5Remedies = data.top_remedies.slice(0, 5).map(r => ({
          name: String(r.name || ""),
          finalScore: Number(r.score) || 0,
          coveredSymptoms: Array.isArray(r.matching_evidence) ? r.matching_evidence : [],
          contradictions: Array.isArray(r.contradictions) ? r.contradictions : [],
          shortNote: String(r.materia_medica_comparison || ""),
          vesInterpretation: String(r.ves_interpretation || "")
        })).filter(r => r.name);
        if (!latestTop5Remedies.length) throw new Error("AI returned no valid remedy candidates.");

        const container = document.getElementById("repertoryCardsList");
        if (!container) throw new Error("Repertorisation result area is unavailable.");
        container.replaceChildren();
        latestTop5Remedies.forEach((remedy, index) => {
          const card = document.createElement("article");
          card.className = "bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-sm";
          const heading = document.createElement("div");
          heading.className = "flex justify-between items-start gap-2";
          const titleWrap = document.createElement("div");
          const title = document.createElement("h4");
          title.className = "font-extrabold text-sm text-teal-950";
          title.textContent = (index + 1) + ". " + remedy.name;
          const score = document.createElement("p");
          score.className = "text-[10px] text-slate-600 mt-1";
          score.textContent = "Comparative AI score: " + remedy.finalScore + "/100 (not a probability)";
          titleWrap.append(title, score);
          const pick = document.createElement("button");
          pick.type = "button";
          pick.className = "bg-teal-600 hover:bg-teal-700 text-white font-bold px-3 py-1.5 rounded-lg text-[10px]";
          pick.textContent = selectedRemedyComparison.includes(remedy.name) ? "✓ Added to comparison" : "Add to comparison";
          pick.setAttribute("aria-pressed", selectedRemedyComparison.includes(remedy.name) ? "true" : "false");
          pick.addEventListener("click", () => toggleRemedyComparison(remedy.name));
          heading.append(titleWrap, pick);
          card.append(heading);

          const addSection = (label, textValue, className) => {
            if (!textValue) return;
            const section = document.createElement("div");
            section.className = "bg-white p-2.5 rounded-xl border border-slate-200";
            const labelNode = document.createElement("strong");
            labelNode.className = "block text-[10px] text-slate-700 mb-1";
            labelNode.textContent = label;
            const body = document.createElement("p");
            body.className = className || "text-[10px] text-slate-700 whitespace-pre-wrap";
            body.textContent = textValue;
            section.append(labelNode, body);
            card.append(section);
          };
          addSection("Materia Medica comparison", remedy.shortNote);
          addSection("VES interpretation (separate layer)", remedy.vesInterpretation);
          addSection("Matching evidence", remedy.coveredSymptoms.join(" • "));
          addSection("Contradictions / missing fit", remedy.contradictions.join(" • "), "text-[10px] text-amber-900 whitespace-pre-wrap");
          container.append(card);
        });

        const warnings = Array.isArray(data.limitations) ? data.limitations : [];
        const disclaimer = document.createElement("div");
        disclaimer.className = "rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10px] leading-relaxed text-amber-950";
        disclaimer.textContent = "AI decision-support only. Comparative scores are not probabilities or treatment recommendations. " +
          (data.dataset_scope || "Candidate scope: current mobile remedy catalogue.") +
          (warnings.length ? " Limitations: " + warnings.join(" ") : "");
        container.prepend(disclaimer);
        const topRemedy = latestTop5Remedies[0]?.name;
        if (topRemedy && typeof generateAIDietRestrictions === "function") {
          document.getElementById("rxParhez").value = generateAIDietRestrictions(topRemedy, diagnosis);
        }
        document.getElementById("repertorySheetContainer")?.classList.remove("hidden");
        selectedRemedyComparison = [];
        renderRemedyComparison();
      } catch (error) {
        console.error("ClassicAI AI repertorisation failed:", error);
        alert("AI repertorisation could not finish: " + (error?.message || "Unexpected error") +
          ". No token is deducted unless the server completes a valid analysis. Retry to safely reuse the same request ID.");
      } finally {
        window.__classicaiRepertorizationRunning = false;
        if (button) {
          button.disabled = false;
          button.innerHTML = button.dataset.originalLabel || '<i class="fa-solid fa-brain text-sm"></i> Run Repertorization & Generate Totality Matrix';
          delete button.dataset.originalLabel;
        }
      }
    }

    function toggleRemedyComparison(remedyName) {
      if (!latestTop5Remedies.some(item => item.name === remedyName)) return;
      if (selectedRemedyComparison.includes(remedyName)) {
        selectedRemedyComparison = selectedRemedyComparison.filter(name => name !== remedyName);
      } else {
        selectedRemedyComparison = [...selectedRemedyComparison, remedyName];
      }
      renderRemedyComparison();
      // Refresh the candidate action labels without changing notes or prescription fields.
      const cards = document.getElementById("repertoryCardsList");
      if (cards) {
        cards.querySelectorAll("article").forEach(card => {
          const title = card.querySelector("h4")?.textContent || "";
          const name = title.replace(/^\\d+\\.\\s*/, "");
          const button = card.querySelector("button");
          if (button) {
            const selected = selectedRemedyComparison.includes(name);
            button.textContent = selected ? "✓ Added to comparison" : "Add to comparison";
            button.setAttribute("aria-pressed", selected ? "true" : "false");
          }
        });
      }
    }

    function renderRemedyComparison() {
      const section = document.getElementById("remedyComparisonSection");
      const status = document.getElementById("remedyComparisonStatus");
      const grid = document.getElementById("remedyComparisonGrid");
      if (!section || !status || !grid) return;
      const selected = latestTop5Remedies.filter(item => selectedRemedyComparison.includes(item.name));
      section.classList.toggle("hidden", selected.length === 0);
      status.textContent = selected.length < 2
        ? "Select at least " + (2 - selected.length) + " more candidate(s) to compare. Selected: " + selected.length
        : "Comparing " + selected.length + " remedies side by side.";
      grid.replaceChildren();
      if (selected.length < 2) return;

      const fields = [
        ["Comparative AI score (not a probability)", item => String(item.finalScore) + "/100"],
        ["Matching evidence", item => item.coveredSymptoms.length ? item.coveredSymptoms.join(" • ") : "Not provided"],
        ["Contradictions / missing fit", item => item.contradictions.length ? item.contradictions.join(" • ") : "Not provided"],
        ["Materia Medica comparison (AI-generated; unverified)", item => item.shortNote || "Not provided"],
        ["VES interpretation (separate, non-ranking layer)", item => item.vesInterpretation || "Not provided"]
      ];
      selected.forEach(item => {
        const card = document.createElement("article");
        card.className = "bg-white border border-indigo-200 rounded-lg p-2.5 space-y-2 min-w-0";
        const heading = document.createElement("h4");
        heading.className = "font-extrabold text-xs text-indigo-950";
        heading.textContent = item.name;
        card.append(heading);
        fields.forEach(([label, valueFor]) => {
          const block = document.createElement("div");
          block.className = "border-t border-slate-100 pt-1.5";
          const labelNode = document.createElement("p");
          labelNode.className = "text-[9px] font-bold uppercase text-slate-500";
          labelNode.textContent = label;
          const valueNode = document.createElement("p");
          valueNode.className = "text-[10px] text-slate-800 whitespace-pre-wrap break-words mt-0.5";
          valueNode.textContent = valueFor(item);
          block.append(labelNode, valueNode);
          card.append(block);
        });
        grid.append(card);
      });
    }

    function pickRemedyForPrescription(remedyName) {
      document.getElementById("rxMed1").value = remedyName;
      goToStep(8);
    }

    // AUTOSAVE & CASE ARCHIVING
    function saveCurrentCaseRecord() {
      if (demoMode) {
        alert("डेमो मोड में मरीज के केस सेव नहीं होते। कृपया केवल काल्पनिक डेटा इस्तेमाल करें।");
        return false;
      }
      if (!currentDoctor || !currentDoctor.reg_no) {
        alert("सुरक्षित डॉक्टर लॉगिन उपलब्ध होने तक मरीज का केस सेव नहीं किया जा सकता।");
        return false;
      }
      const pName = document.getElementById("pName").value.trim();
      const rx1 = document.getElementById("rxMed1").value.trim();
      
      if (!pName && !rx1) return false;

      const caseData = {
        id: Date.now(),
        doctor_reg: currentDoctor ? currentDoctor.reg_no : "—",
        patient_name: pName || "अज्ञात रोगी (Unnamed)",
        patient_age: document.getElementById("pAge").value || "--",
        patient_gender: document.getElementById("pGender").value,
        patient_phone: document.getElementById("pPhone").value.trim(),
        disease_type: document.getElementById("pDiseaseType").value,
        diagnosis: document.getElementById("pDiagnosis").value,
        diagnosis_title: document.getElementById("pDiagnosis").selectedOptions[0].text,
        selected_rubrics: [...selectedRubricsList],
        thermal: document.getElementById("pThermalVal").value,
        thirst: document.getElementById("pThirstVal").value,
        prescription: {
          rx1: document.getElementById("rxMed1").value,
          pot1: document.getElementById("rxPot1").value,
          rep1: document.getElementById("rxRep1").value,
          rx2: document.getElementById("rxMed2").value,
          pot2: document.getElementById("rxPot2").value,
          rep2: document.getElementById("rxRep2").value,
          rx3: document.getElementById("rxMed3").value,
          pot3: document.getElementById("rxPot3").value,
          rep3: document.getElementById("rxRep3").value,
          rx4: document.getElementById("rxMed4").value,
          pot4: document.getElementById("rxPot4").value,
          rep4: document.getElementById("rxRep4").value,
          rx5: document.getElementById("rxMed5").value,
          pot5: document.getElementById("rxPot5").value,
          rep5: document.getElementById("rxRep5").value,
        },
        diet_notes: document.getElementById("rxParhez").value,
        followup_date: document.getElementById("rxFollowup").value,
        doctor_notes: document.getElementById("pOtherStep8").value,
        saved_at: new Date().toLocaleDateString('hi-IN') + ' ' + new Date().toLocaleTimeString('hi-IN', { hour: '2-digit', minute: '2-digit' })
      };

      // Patient data is sensitive health information. Keep it only in memory until secure per-doctor cloud storage is ready.
      sessionCases.unshift(caseData);
      return true;
    }

    function finishCaseTaking() {
      const savedToSession = saveCurrentCaseRecord();
      if (!demoMode && !savedToSession) return;
      if (savedToSession) {
        alert("यह केस केवल इस सक्रिय सत्र में अस्थायी रूप से रखा गया है। लॉगआउट या पेज रीफ्रेश करने पर यह मिट जाएगा। स्थायी क्लाउड सेविंग अभी उपलब्ध नहीं है।");
      }

      document.getElementById("pName").value = "";
      document.getElementById("pAge").value = "";
      document.getElementById("pPhone").value = "91";
      document.getElementById("pDiagnosis").selectedIndex = 0;

      for(let i = 1; i <= 8; i++) {
        const field = document.getElementById(`pOtherStep${i}`);
        if(field) field.value = "";
      }

      for(let i = 1; i <= 5; i++) {
        const med = document.getElementById(`rxMed${i}`);
        if(med) med.value = "";
      }

      selectedRubricsList = [];
      document.querySelectorAll('.selectable-card.selected').forEach(c => c.classList.remove('selected'));
      updateSelectedRubricsUI();
      latestTop5Remedies = [];
      document.getElementById("repertorySheetContainer").classList.add("hidden");
      document.getElementById("aiSuggestedQuestionsBox").classList.add("hidden");

      goToStep(1);
    }

    // HISTORY DIALOG CONTROLS
    function openHistoryModal() {
      document.getElementById("historyModal").classList.remove("hidden");
      renderCasesHistoryList();
    }

    function closeHistoryModal() {
      document.getElementById("historyModal").classList.add("hidden");
    }

    function renderCasesHistoryList(filterQuery = "") {
      const container = document.getElementById("historyListContainer");
      if (!container) return;

      let cases = [];
      try {
        cases = [...sessionCases];
      } catch (e) { cases = []; }

      if (filterQuery) {
        const q = filterQuery.toLowerCase();
        cases = cases.filter(c => 
          (c.patient_name || "").toLowerCase().includes(q) || 
          (c.patient_phone || "").includes(q) ||
          (c.diagnosis_title || "").toLowerCase().includes(q)
        );
      }

      container.innerHTML = "";

      if (cases.length === 0) {
        container.innerHTML = `
          <div class="text-center py-8 text-slate-400">
            <i class="fa-solid fa-folder-open text-2xl mb-1 text-slate-300"></i>
            <p class="text-xs">कोई सेव किया हुआ केस नहीं मिला।</p>
          </div>
        `;
        return;
      }

      cases.forEach((item) => {
        const card = document.createElement("div");
        card.className = "bg-slate-50 border border-slate-200 p-2.5 rounded-xl space-y-1.5 shadow-sm hover:border-teal-400 transition";
        card.innerHTML = `          <div class="flex justify-between items-start">
            <div>
              <h4 class="font-bold text-xs text-teal-950">${escapeHTML(item.patient_name)}</h4>
              <p class="text-[10px] text-slate-500">${escapeHTML(item.patient_age)} Yrs / ${escapeHTML(item.patient_gender)} | ${escapeHTML(item.patient_phone)}</p>
            </div>
            <span class="text-[9px] bg-teal-100 text-teal-800 font-bold px-1.5 py-0.5 rounded">${escapeHTML(item.saved_at || item.date)}</span>
          </div>

          <p class="text-[10px] text-slate-700 truncate"><strong>रोग:</strong> ${escapeHTML(item.diagnosis_title || item.diagnosis)}</p>
          <p class="text-[10px] text-teal-800 font-semibold truncate"><strong>Rx 1:</strong> ${escapeHTML(item.prescription ? (item.prescription.rx1 || "Not selected") : "--")}</p>

          <div class="flex gap-1.5 pt-1 border-t">
            <button type="button" onclick="loadCaseIntoWorkspace(${item.id})" class="flex-1 bg-teal-700 hover:bg-teal-800 text-white font-bold py-1 rounded-lg text-[10px]">
              <i class="fa-solid fa-folder-open mr-1"></i> View / Load
            </button>
            <button type="button" onclick="shareHistoryCaseWA(${item.id})" class="bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-1 rounded-lg text-[10px]" title="Share on WhatsApp">
              <i class="fa-brands fa-whatsapp"></i>
            </button>
            <button type="button" onclick="deleteHistoryCase(${item.id})" class="bg-rose-100 hover:bg-rose-200 text-rose-700 px-2 py-1 rounded-lg text-[10px]" title="Delete">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        `;
        container.appendChild(card);
      });
    }

    function filterCasesHistory() {
      const q = document.getElementById("historySearchInput").value.trim();
      renderCasesHistoryList(q);
    }

    function loadCaseIntoWorkspace(caseId) {
      let cases = [...sessionCases];
      const c = cases.find(item => item.id === caseId);
      if (!c) return;

      document.getElementById("pName").value = c.patient_name || "";
      document.getElementById("pAge").value = c.patient_age || "";
      document.getElementById("pGender").value = c.patient_gender || "Male";
      document.getElementById("pPhone").value = c.patient_phone || "91";
      document.getElementById("pDiseaseType").value = c.disease_type || "Chronic";
      if (c.diagnosis) {
        document.getElementById("pDiagnosis").value = c.diagnosis;
        onDiagnosisChange();
      }

      selectedRubricsList = c.selected_rubrics || [];
      updateSelectedRubricsUI();

      if (c.prescription) {
        document.getElementById("rxMed1").value = c.prescription.rx1 || "";
        document.getElementById("rxPot1").value = c.prescription.pot1 || "200C";
        document.getElementById("rxRep1").value = c.prescription.rep1 || "";
        document.getElementById("rxMed2").value = c.prescription.rx2 || "";
        document.getElementById("rxPot2").value = c.prescription.pot2 || "6X";
        document.getElementById("rxRep2").value = c.prescription.rep2 || "";
        document.getElementById("rxMed3").value = c.prescription.rx3 || "";
        document.getElementById("rxPot3").value = c.prescription.pot3 || "Q (MT)";
        document.getElementById("rxRep3").value = c.prescription.rep3 || "";
        document.getElementById("rxMed4").value = c.prescription.rx4 || "";
        document.getElementById("rxPot4").value = c.prescription.pot4 || "1M";
        document.getElementById("rxRep4").value = c.prescription.rep4 || "";
        document.getElementById("rxMed5").value = c.prescription.rx5 || "";
        document.getElementById("rxPot5").value = c.prescription.pot5 || "Q (MT)";
        document.getElementById("rxRep5").value = c.prescription.rep5 || "";
      }

      document.getElementById("rxParhez").value = c.diet_notes || "";
      document.getElementById("rxFollowup").value = c.followup_date || "";

      closeHistoryModal();
      goToStep(1);
    }

    function deleteHistoryCase(caseId) {
      if (!confirm("क्या आप इस केस हिस्ट्री को हटाना चाहते हैं?")) return;
      let cases = [...sessionCases];
      cases = cases.filter(c => c.id !== caseId);
      sessionCases = cases;
      renderCasesHistoryList(document.getElementById("historySearchInput").value.trim());
    }

    function shareHistoryCaseWA(caseId) {
      let cases = [...sessionCases];
      const c = cases.find(item => item.id === caseId);
      if (!c) return;

      const phone = (c.patient_phone || "").replace(/\D/g, "");
      let rx = "";
      if (c.prescription) {
        for (let i = 1; i <= 5; i++) {
          const m = c.prescription[`rx${i}`];
          const p = c.prescription[`pot${i}`] || "";
          const r = c.prescription[`rep${i}`] || "";
          if (m) rx += `${i}. *${m}* (${p}) - ${r}\n`;
        }
      }

      const msg = `*${currentDoctor ? currentDoctor.clinic_name : 'ClassicalAI_ver_3.0'}*\n*${currentDoctor ? currentDoctor.doctor_name : 'Physician'}*\n----------------\n*रोगी:* ${c.patient_name}\n*तारीख:* ${c.saved_at || c.date}\n*रोग निदान:* ${c.diagnosis_title || c.diagnosis}\n\n*Rx (पर्चा):*\n${rx || 'Constitutional Remedy'}\n*परहेज:*\n${c.diet_notes || 'सामान्य होम्योपैथिक निर्देश'}\n\n_ClassicalAI_ver_3.0 Protocol_`;
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank");
    }

    // PDF GENERATION & DOWNLOAD
    async function downloadPrescriptionPdf() {
      const element = document.getElementById("printablePrescriptionArea");
      if (!element) { alert("The printable prescription area is unavailable."); return; }
      if (typeof window.html2pdf !== "function") { alert("PDF generator did not load. Check your internet connection and retry."); return; }
      try {
        preparePrintableArea();
        element.style.display = "block";
        // Let the browser lay out the complete report before html2canvas captures it.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const opt = {
          margin: [8, 8, 8, 8],
          filename: `${document.getElementById("pName")?.value?.trim() || "Patient"}_Prescription.pdf`,
          image: { type: "jpeg", quality: 0.98 },
          html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff", scrollY: 0 },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
          pagebreak: { mode: ["css", "legacy"], avoid: ["tr", "article"] }
        };
        await window.html2pdf().set(opt).from(element).save();
      } catch (error) {
        console.error("ClassicAI PDF generation failed:", error);
        alert("PDF could not be generated: " + (error?.message || "Please retry."));
      } finally {
        element.style.display = "none";
      }
    }

    function preparePrintableArea() {
      const name = document.getElementById("pName").value.trim() || "Patient";
      const age = document.getElementById("pAge").value || "--";
      const gender = document.getElementById("pGender").value;
      const dxText = document.getElementById("pDiagnosis").selectedOptions[0].text;
      const parhez = document.getElementById("rxParhez").value;
      const followup = document.getElementById("rxFollowup").value;

      let rxHtml = "<ol style='padding-left: 20px; margin: 0;'>";
      for (let i = 1; i <= 5; i++) {
        const m = document.getElementById(`rxMed${i}`).value;
        const p = document.getElementById(`rxPot${i}`).value;
        const r = document.getElementById(`rxRep${i}`).value;
        if (m) {
          rxHtml += `<li style='margin-bottom: 5px;'><strong>${escapeHTML(m)}</strong> (${escapeHTML(p)}) — <em>${escapeHTML(r)}</em></li>`;
        }
      }
      rxHtml += "</ol>";

      setText("pdfClinicName", currentDoctor ? currentDoctor.clinic_name : "ClassicalAI_ver_3.0");
      setText("pdfDocName", currentDoctor ? currentDoctor.doctor_name : "Classical Homeopathic Physician");
      setText("pdfDoctorRegNo", currentDoctor ? currentDoctor.reg_no : "—");
      setText("pdfClinicAddress", currentDoctor ? currentDoctor.clinic_address : "");
      const pdfLogo = document.getElementById("pdfClinicLogo");
      const pdfLogoUrl = currentDoctor?.logo_url || "";
      if (pdfLogo) { pdfLogo.src = /^https?:\/\//i.test(pdfLogoUrl) ? pdfLogoUrl : ""; pdfLogo.style.display = pdfLogo.src ? "block" : "none"; }
      setText("pdfPrescriptionDate", new Date().toLocaleDateString('hi-IN'));
      setText("pdfPatientName", name);
      setText("pdfPatientAgeGender", `${age} Yrs / ${gender}`);
      setText("pdfPatientDiagnosis", dxText);
      document.getElementById("pdfMedicinesList").innerHTML = rxHtml;
      setText("pdfDietRestrictions", parhez);
      setText("pdfFollowupDate", followup || "As advised");

      setText("pdfRubricsList", selectedRubricsList.length > 0 ? selectedRubricsList.join(", ") : "No manual rubrics selected");

      // Include the actual AI result set in the exported PDF, not only the prescription matrix.
      const pdfWarning = document.getElementById("pdfAICompletenessWarning");
      if (pdfWarning) pdfWarning.textContent = document.getElementById("aiCompletenessWarning")?.textContent?.trim() || "No AI completeness warning was returned.";
      const pdfDifferential = document.getElementById("pdfAIDifferentialList");
      if (pdfDifferential) {
        pdfDifferential.replaceChildren();
        const safeText = value => String(value == null || value === "" ? "Not provided" : value);
        const addPdfField = (card, label, value) => {
          const block = document.createElement("div");
          block.style.cssText = "margin-top:5px;";
          const strong = document.createElement("strong");
          strong.style.cssText = "font-size:9px;color:#475569;";
          strong.textContent = label + ": ";
          const text = document.createElement("span");
          text.style.cssText = "font-size:9px;color:#1f2937;white-space:pre-wrap;";
          text.textContent = safeText(value);
          block.append(strong, text);
          card.append(block);
        };
        if (latestTop5Remedies.length) {
          latestTop5Remedies.forEach((remedy, index) => {
            const card = document.createElement("article");
            card.style.cssText = "border:1px solid #cbd5e1;border-radius:6px;padding:8px;page-break-inside:avoid;";
            const heading = document.createElement("h4");
            heading.style.cssText = "font-size:11px;font-weight:bold;color:#0f766e;margin:0;";
            heading.textContent = (index + 1) + ". " + remedy.name + " — Comparative AI score: " + remedy.finalScore + "/100 (not a probability)";
            card.append(heading);
            addPdfField(card, "Matching evidence", Array.isArray(remedy.coveredSymptoms) && remedy.coveredSymptoms.length ? remedy.coveredSymptoms.join(" • ") : "Not provided");
            addPdfField(card, "Contradictions / missing fit", Array.isArray(remedy.contradictions) && remedy.contradictions.length ? remedy.contradictions.join(" • ") : "Not provided");
            addPdfField(card, "Materia Medica comparison (AI-generated; unverified)", remedy.shortNote);
            addPdfField(card, "VES interpretation (separate; does not affect ranking)", remedy.vesInterpretation);
            pdfDifferential.append(card);
          });
        } else {
          const empty = document.createElement("p");
          empty.style.cssText = "font-size:10px;color:#64748b;";
          empty.textContent = "No AI remedy differential results are available for this case.";
          pdfDifferential.append(empty);
        }
        if (selectedRemedyComparison.length >= 2) {
          const selectedNames = selectedRemedyComparison.join(", ");
          const comparison = document.createElement("p");
          comparison.style.cssText = "font-size:9px;color:#3730a3;margin-top:6px;";
          comparison.textContent = "Selected for side-by-side comparison: " + selectedNames;
          pdfDifferential.append(comparison);
        }
      }
      const tbody = document.getElementById("pdfRepertoryTableBody");
      tbody.innerHTML = "";

      if (latestTop5Remedies.length > 0) {
        latestTop5Remedies.forEach((rem, idx) => {
          tbody.innerHTML += `
            <tr style="border-bottom: 1px solid #e2e8f0; ${idx % 2 === 1 ? 'background-color: #f8fafc;' : ''}">
              <td style="padding: 5px 8px; border: 1px solid #cbd5e1;">${idx + 1}</td>
              <td style="padding: 5px 8px; border: 1px solid #cbd5e1;"><strong>${rem.name}</strong></td>
              <td style="padding: 5px 8px; border: 1px solid #cbd5e1;">${rem.thermal} | ${rem.miasm}</td>
              <td style="padding: 5px 8px; border: 1px solid #cbd5e1;">${rem.finalScore}</td>
            </tr>
          `;
        });
      } else {
        tbody.innerHTML = `<tr><td colspan="4" style="padding: 6px; text-align: center; color: #6b7280; border: 1px solid #cbd5e1;">Constitutional Similimum selected directly.</td></tr>`;      }
    }

    function sendWhatsAppPrescriptionAndRepertory() {
      const phone = document.getElementById("pPhone").value.replace(/\D/g, "");
      const name = document.getElementById("pName").value || "Patient";
      const dxText = document.getElementById("pDiagnosis").selectedOptions[0].text;
      const parhez = document.getElementById("rxParhez").value;
      const followup = document.getElementById("rxFollowup").value;

      let rx = "";
      for (let i = 1; i <= 5; i++) {
        const m = document.getElementById(`rxMed${i}`).value;
        const p = document.getElementById(`rxPot${i}`).value;
        const r = document.getElementById(`rxRep${i}`).value;
        if (m) rx += `${i}. *${m}* (${p}) - ${r}\n`;
      }

      if (!rx) {
        alert("कृपया कम से कम एक दवा का नाम दर्ज करें।");
        return;
      }

      const rubricsCovered = selectedRubricsList.slice(0, 4).join(", ") || "Synthesis & GNM Totality";

      const msg = `*${currentDoctor ? currentDoctor.clinic_name : 'ClassicalAI_ver_3.0'}*\n*${currentDoctor ? currentDoctor.doctor_name : 'Physician'}*\n----------------\n*रोगी:* ${name}\n*रोग निदान:* ${dxText}\n*टोटैलिटी आधार:* ${rubricsCovered}\n\n*Rx (होम्योपैथिक पर्चा):*\n${rx}\n*परहेज एवं सामान्य निर्देश:*\n${parhez}\n\n*अगला फॉलो-अप:* ${followup}\n\n_ClassicalAI_ver_3.0 Protocol_`;
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank");
    }

    // ClassicAI Basic Subscription — all prices and entitlements are enforced server-side.
    function showRechargeStatus(message, isError = true) {
      const status = document.getElementById("rechargeStatus");
      if (!status) return;
      status.innerText = message;
      status.classList.remove("hidden");
      status.classList.toggle("bg-amber-50", isError);
      status.classList.toggle("border-amber-200", isError);
      status.classList.toggle("text-amber-900", isError);
      status.classList.toggle("bg-emerald-50", !isError);
      status.classList.toggle("border-emerald-200", !isError);
      status.classList.toggle("text-emerald-900", !isError);
    }

    function setSubscriptionDismissible(canDismiss) {
      for (const id of ["subscriptionCloseX", "subscriptionCloseFooter"]) {
        const control = document.getElementById(id);
        if (control) control.classList.toggle("hidden", !canDismiss);
      }
    }

    async function refreshBasicSubscriptionStatus(showGate = false) {
      if (demoMode) {
        basicSubscriptionActive = true;
        subscriptionCheckPending = false;
        return { active: true, demo: true };
      }
      if (!currentDoctor || !supabaseClient) {
        basicSubscriptionActive = false;
        if (showGate) openRechargeModal();
        return { active: false };
      }
      if (showGate) {
        subscriptionCheckPending = true;
        document.getElementById("rechargeModal")?.classList.remove("hidden");
        setSubscriptionDismissible(false);
        showRechargeStatus("Checking your ClassicAI subscription securely…", true);
      }
      try {
        const { data, error } = await supabaseClient.functions.invoke("get-basic-subscription-status", { body: {} });
        if (error || !data) throw new Error(data?.error || "Subscription status could not be verified.");
        const subscriptionIsActive = data.active === true;
        const enforcementEnabled = data.enforcementEnabled === true;
        // Keep current doctors working during the staged rollout. The server-side
        // switch becomes authoritative only after checkout and webhook tests pass.
        basicSubscriptionActive = !enforcementEnabled || subscriptionIsActive;
        basicSubscriptionCheckoutEnabled = data.checkoutEnabled === true;
        if (Number.isSafeInteger(Number(data.balance))) {
          currentDoctor.ai_tokens = Number(data.balance);
          setText("headerTokenCount", currentDoctor.ai_tokens);
          setText("walletModalTokens", currentDoctor.ai_tokens);
        }
        setSubscriptionDismissible(basicSubscriptionActive);
        const button = document.getElementById("payRazorpayButton");
        if (button) {
          button.disabled = !basicSubscriptionCheckoutEnabled;
          button.innerText = basicSubscriptionCheckoutEnabled
            ? (basicSubscriptionActive ? "Renew for ₹2,999" : "Subscribe for ₹2,999")
            : "Secure checkout not enabled yet";
        }
        if (basicSubscriptionActive) {
          if (!enforcementEnabled && !subscriptionIsActive) {
            showRechargeStatus("ClassicAI Basic is ₹2,999 for 12 months with 50 credits. Subscription enforcement is staged and existing access is continuing until secure checkout and payment testing are completed.", false);
          } else {
            const expiry = data.expiresAt ? new Date(data.expiresAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "not available";
            showRechargeStatus("Your ClassicAI Basic subscription is active until " + expiry + ". Current repertorisation balance: " + currentDoctor.ai_tokens + " credits.", false);
          }
          if (showGate) {
            document.getElementById("rechargeModal")?.classList.add("hidden");
            goToStep(1);
          }
        } else {
          showRechargeStatus(
            basicSubscriptionCheckoutEnabled
              ? "An active Basic subscription is required. Subscribe for ₹2,999; 50 credits are added after payment is verified."
              : "An active Basic subscription is required. Secure checkout is not enabled yet; no payment can be taken. Please contact the administrator.",
            true
          );
          if (showGate) document.getElementById("rechargeModal")?.classList.remove("hidden");
        }
        return data;
      } catch (error) {
        basicSubscriptionActive = false;
        setSubscriptionDismissible(false);
        const button = document.getElementById("payRazorpayButton");
        if (button) { button.disabled = true; button.innerText = "Subscription status unavailable"; }
        showRechargeStatus(error?.message || "Could not verify your subscription. Please retry or contact support.", true);
        if (showGate) document.getElementById("rechargeModal")?.classList.remove("hidden");
        return { active: false, error: error?.message };
      } finally {
        subscriptionCheckPending = false;
      }
    }

    async function enforceBasicSubscriptionAccess() {
      await refreshBasicSubscriptionStatus(true);
    }

    function openRechargeModal() {
      const modal = document.getElementById("rechargeModal");
      if (!modal) return;
      modal.classList.remove("hidden");
      if (demoMode) {
        setSubscriptionDismissible(true);
        showRechargeStatus("Safe Demo mode is active. No real subscription or payment is used.", false);
        return;
      }
      if (!currentDoctor || !supabaseClient) {
        setSubscriptionDismissible(false);
        showRechargeStatus("Sign in with an approved doctor account to check subscription access.", true);
        return;
      }
      void refreshBasicSubscriptionStatus(false);
    }

    function closeRechargeModal() {
      if (!demoMode && !basicSubscriptionActive) return;
      document.getElementById("rechargeModal")?.classList.add("hidden");
    }

    async function payViaRazorpay() {
      if (demoMode || !currentDoctor || !supabaseClient) {
        showRechargeStatus("Please sign in with an active doctor account before subscribing.", true);
        return;
      }
      if (!basicSubscriptionCheckoutEnabled) {
        showRechargeStatus("Secure subscription checkout is not enabled yet. No payment has been taken.", true);
        return;
      }
      if (!window.Razorpay) {
        showRechargeStatus("Razorpay Checkout could not load. Check your internet connection and retry.", true);
        return;
      }
      const button = document.getElementById("payRazorpayButton");
      if (button) { button.disabled = true; button.innerText = "Preparing secure subscription…"; }
      try {
        const { data: order, error } = await supabaseClient.functions.invoke("create-basic-subscription-order", { body: {} });
        if (error || !order?.orderId || !order?.keyId || order.amount !== 299900) {
          throw new Error(order?.error || "Subscription order could not be prepared.");
        }
        const checkout = new window.Razorpay({
          key: order.keyId,
          amount: order.amount,
          currency: order.currency,
          name: order.name || "ClassicAI",
          description: order.description || "Basic Subscription — 12 months",
          order_id: order.orderId,
          prefill: order.prefill || {},
          theme: { color: "#0f766e" },
          modal: { ondismiss: () => {
            if (button) {
              button.disabled = !basicSubscriptionCheckoutEnabled;
              button.innerText = basicSubscriptionActive ? "Renew for ₹2,999" : "Subscribe for ₹2,999";
            }
          } },
          handler: async function (response) {
            showRechargeStatus("Payment submitted. Verifying captured payment with Razorpay…", false);
            try {
              const { data: verified, error: verifyError } = await supabaseClient.functions.invoke("verify-basic-subscription-payment", {
                body: {
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature
                }
              });
              if (verifyError || !verified?.success) {
                throw new Error(verified?.error || "Payment verification is pending. Do not pay again; retain payment ID " + (response.razorpay_payment_id || ""));
              }
              if (Number.isSafeInteger(Number(verified.balance))) {
                currentDoctor.ai_tokens = Number(verified.balance);
                setText("headerTokenCount", currentDoctor.ai_tokens);
                setText("walletModalTokens", currentDoctor.ai_tokens);
              }
              await refreshBasicSubscriptionStatus(false);
              if (!basicSubscriptionActive) throw new Error("Payment verified, but entitlement refresh is pending. Contact support with payment ID " + response.razorpay_payment_id);
              showRechargeStatus("Subscription activated. 50 credits added. Your subscription is active for 12 months.", false);
              if (button) { button.disabled = false; button.innerText = "Renew for ₹2,999"; }
              window.setTimeout(() => {
                document.getElementById("rechargeModal")?.classList.add("hidden");
                goToStep(1);
              }, 1400);
            } catch (error) {
              showRechargeStatus((error?.message || "Payment verification is pending.") + " Payment ID: " + (response.razorpay_payment_id || "not available"), true);
              if (button) { button.disabled = !basicSubscriptionCheckoutEnabled; button.innerText = "Retry verification / Subscribe"; }
            }
          }
        });
        checkout.on("payment.failed", function (response) {
          const description = response?.error?.description || "Payment did not complete.";
          showRechargeStatus(description + " If money was deducted, do not pay again immediately; contact support with the payment reference.", true);
          if (button) { button.disabled = !basicSubscriptionCheckoutEnabled; button.innerText = basicSubscriptionActive ? "Renew for ₹2,999" : "Subscribe for ₹2,999"; }
        });
        checkout.open();
      } catch (error) {
        showRechargeStatus(error?.message || "Could not start subscription checkout.", true);
        if (button) { button.disabled = !basicSubscriptionCheckoutEnabled; button.innerText = basicSubscriptionActive ? "Renew for ₹2,999" : "Subscribe for ₹2,999"; }
      }
    }

    function copyUpiId() {
      alert("Please use the secure Razorpay Checkout payment flow.");
    }
    function requestAdminRechargeWA() {
      alert("Please use the secure Razorpay Checkout payment flow.");
    }

    // AUTO-BOOT: do not enumerate doctor records with the public anon key.
    // The previous client queried every row in doctors and cached records in localStorage.
    async function syncDatabaseOnBoot() {
      // Intentionally disabled until authenticated, per-user server-side access is configured.
      return;
    }

    window.addEventListener('DOMContentLoaded', () => {
      // Fail closed: never restore an unverified localStorage doctor session.
      try { localStorage.removeItem("homoeo_current_doctor"); } catch(e) {}
      try { localStorage.removeItem("homoeo_master_doctors_db"); } catch(e) {}
      // Legacy patient archives are not loaded. Existing archives are not auto-deleted to avoid silent data loss.
      initializeAuthLinkFlow();
      document.getElementById("forgotDoctorPassword")?.addEventListener("click", requestDoctorPasswordReset);
      document.getElementById("saveDoctorPassword")?.addEventListener("click", saveDoctorPassword);
      restoreAuthenticatedDoctor();
      document.getElementById("clearRemedyComparison")?.addEventListener("click", () => {
        selectedRemedyComparison = [];
        renderRemedyComparison();
        const cards = document.getElementById("repertoryCardsList");
        cards?.querySelectorAll("article button").forEach(button => {
          button.textContent = "Add to comparison";
          button.setAttribute("aria-pressed", "false");
        });
      });
    });
