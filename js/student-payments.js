import { auth, db } from "./firebase-config.js";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  query,
  where,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

import { onAuthStateChanged } from
  "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

document.addEventListener("DOMContentLoaded", () => {
  const $ = (id) => document.getElementById(id);

  const searchInput = $("student-payment-search");
  const statusFilter = $("student-payment-status-filter");
  const tableBody = $("student-payments-table-body");
  const assignedFeesBody = $("student-assigned-fees-body");
  const paymentForm = $("student-payment-form");
  const message = $("student-payment-message");

  const totalFeesElement = $("student-total-fees");
  const amountPaidElement = $("student-amount-paid");
  const outstandingElement = $("student-outstanding-balance");
  const upcomingAmountElement = $("student-upcoming-due-amount");
  const upcomingInfoElement = $("student-upcoming-due-info");

  const upiElement = $("student-academy-upi");
  const payeeElement = $("student-academy-payee");

  const feeSelect = $("student-fee-select");
  const installmentGroup = $("student-installment-group");
  const installmentSelect = $("student-installment-select");
  const installmentHelp = $("student-installment-help");
  const amountInput = $("student-payment-amount");
  const methodSelect = $("student-payment-method");
  const referenceInput = $("student-payment-reference");
  const dateInput = $("student-payment-date");

  let currentUser = null;
  let studentProfile = null;
  let feeRecords = [];
  let paymentRecords = [];
  let academyId = "";
  let isSubmitting = false;

  function showMessage(text, type = "info") {
    if (!message) return;

    message.textContent = text;
    message.dataset.type = type;
  }

  function setText(element, value) {
    if (element) element.textContent = value;
  }

  function formatAmount(amount) {
    const value = Number(amount);

    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Number.isFinite(value) ? value : 0);
  }

  function formatDate(value) {
    if (!value) return "—";

    if (typeof value.toDate === "function") {
      return value.toDate().toLocaleDateString("en-IN");
    }

    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value);

    return date.toLocaleDateString("en-IN");
  }

function formatStatus(status) {
    const labels = {
      pending: "Pending",
      pending_review: "Pending review",
      approved: "Approved",
      rejected: "Rejected",
      paid: "Paid",
      partial: "Partially paid",
      unpaid: "Pending"
    };

    return labels[String(status || "").toLowerCase()] || "Pending";
  }

  function getFeeBalance(fee) {
    return Math.max(
      0,
      (Number(fee.amount) || 0) - (Number(fee.amountPaid) || 0)
    );
  }

  function getInstallmentBalance(installment) {
    return Math.max(
      0,
      (Number(installment.amount) || 0) -
      (Number(installment.amountPaid) || 0)
    );
  }

  function getSelectedFee() {
    return feeRecords.find((fee) => fee.id === feeSelect?.value) || null;
  }

  function getSelectedInstallment(fee = getSelectedFee()) {
    if (!fee || fee.paymentPlan !== "installments") return null;

    return (Array.isArray(fee.installments) ? fee.installments : [])
      .find((item) => Number(item.number) === Number(installmentSelect?.value))
      || null;
  }

  function getPayableBalance(fee = getSelectedFee()) {
    if (!fee) return 0;

    if (fee.paymentPlan === "installments") {
      const installment = getSelectedInstallment(fee);
      return installment ? getInstallmentBalance(installment) : 0;
    }

    return getFeeBalance(fee);
  }

  function renderUpcomingDue() {
    if (!upcomingAmountElement || !upcomingInfoElement) return;

    const todayStr = new Date().toISOString().split("T")[0];
    let nearestDue = null;

    feeRecords.forEach((fee) => {
      const total = Number(fee.amount) || 0;
      const paid = Number(fee.amountPaid) || 0;
      const balance = Math.max(0, total - paid);

      if (balance <= 0 || fee.status === "paid") return;

      if (fee.paymentPlan === "installments" && Array.isArray(fee.installments)) {
        fee.installments.forEach((inst) => {
          const instPaid = Number(inst.amountPaid) || 0;
          const instTotal = Number(inst.amount) || 0;
          const instBalance = Math.max(0, instTotal - instPaid);

          if (instBalance > 0 && inst.dueDate) {
            if (!nearestDue || inst.dueDate < nearestDue.dueDate) {
              nearestDue = {
                feeType: `${fee.feeType || "Fee"} (Inst. #${inst.number})`,
                balance: instBalance,
                dueDate: inst.dueDate
              };
            }
          }
        });
      } else {
        if (fee.dueDate) {
          if (!nearestDue || fee.dueDate < nearestDue.dueDate) {
            nearestDue = {
              feeType: fee.feeType || "General Fee",
              balance: balance,
              dueDate: fee.dueDate
            };
          }
        }
      }
    });

    if (!nearestDue) {
      upcomingAmountElement.textContent = "No Dues";
      upcomingInfoElement.textContent = "You have no outstanding payments remaining.";
      return;
    }

    upcomingAmountElement.textContent = formatAmount(nearestDue.balance);
    const isOverdue = nearestDue.dueDate < todayStr;
    upcomingInfoElement.textContent = `${nearestDue.feeType} — Due Date: ${formatDate(nearestDue.dueDate)} ${isOverdue ? "(Overdue)" : ""}`;
  }

  // ---------------- TABS ----------------

  function activateTab(panelId) {
    document.querySelectorAll("[data-fee-tab]").forEach((button) => {
      const active = button.dataset.feeTab === panelId;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });

    document.querySelectorAll(".fee-tab-panel").forEach((panel) => {
      panel.hidden = panel.id !== panelId;
    });
  }

  document.querySelectorAll("[data-fee-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      activateTab(button.dataset.feeTab);
    });
  });

  function updateSummary() {
    const totalFees = feeRecords.reduce(
      (sum, fee) => sum + (Number(fee.amount) || 0), 0
    );

    const totalPaid = feeRecords.reduce(
      (sum, fee) => sum + (Number(fee.amountPaid) || 0), 0
    );

    const outstanding = feeRecords.reduce(
      (sum, fee) => sum + getFeeBalance(fee), 0
    );

    setText(totalFeesElement, formatAmount(totalFees));
    setText(amountPaidElement, formatAmount(totalPaid));
    setText(outstandingElement, formatAmount(outstanding));
  }

  function createInstallmentDetails(fee) {
    const installments = Array.isArray(fee.installments)
      ? fee.installments
      : [];

    const wrapper = document.createElement("div");
    wrapper.className = "fee-installment-details";

    if (fee.paymentPlan !== "installments" || installments.length === 0) {
      wrapper.textContent = "No installment schedule";
      return wrapper;
    }

    const heading = document.createElement("h4");
    heading.textContent = `Installment Schedule (${installments.length})`;
    wrapper.appendChild(heading);

    const tableContainer = document.createElement("div");
    tableContainer.className = "table-container";

    const table = document.createElement("table");
    table.className = "data-table";

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");

    [
      "Installment",
      "Due Date",
      "Scheduled",
      "Paid",
      "Balance",
      "Status"
    ].forEach((headingText) => {
      const th = document.createElement("th");
      th.textContent = headingText;
      headerRow.appendChild(th);
    });

    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");

    installments.forEach((item) => {
      const scheduled = Math.round((Number(item.amount) || 0) * 100) / 100;
      const paid = Math.round((Number(item.amountPaid) || 0) * 100) / 100;
      const balance = Math.max(0, Math.round((scheduled - paid) * 100) / 100);

      const status =
        balance <= 0
          ? "Paid"
          : paid > 0
            ? "Partial"
            : "Pending";

      const row = document.createElement("tr");

      [
        item.number ?? "—",
        item.dueDate || "—",
        formatAmount(scheduled),
        formatAmount(paid),
        formatAmount(balance),
        status
      ].forEach((value) => {
        const td = document.createElement("td");
        td.textContent = String(value);
        row.appendChild(td);
      });

      tbody.appendChild(row);
    });

    table.appendChild(tbody);
    tableContainer.appendChild(table);
    wrapper.appendChild(tableContainer);

    return wrapper;
  }

function renderAssignedFees() {
    if (!assignedFeesBody) return;

    assignedFeesBody.replaceChildren();

    if (!feeRecords.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 8;
      cell.textContent = "No fee assignments found.";
      row.appendChild(cell);
      assignedFeesBody.appendChild(row);
      return;
    }

    feeRecords.forEach((fee) => {
      const row = document.createElement("tr");

      const total = Number(fee.amount) || 0;
      const paid = Number(fee.amountPaid) || 0;
      const balance = Math.max(0, total - paid);

      // Check if there is an active pending payment submission for this fee
      const hasPendingReview = paymentRecords.some(
        (p) => p.feeId === fee.id && String(p.status).toLowerCase() === "pending_review"
      );

      const displayStatus = hasPendingReview ? "Pending review" : formatStatus(fee.status);

      [
        fee.feeType || "General",
        fee.description || "—",
        formatAmount(total),
        formatAmount(paid),
        formatAmount(balance),
        fee.dueDate || "—",
        fee.paymentPlan === "installments" ? "Installments" : "Full payment",
        displayStatus
      ].forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        row.appendChild(cell);
      });

      assignedFeesBody.appendChild(row);

      if (fee.paymentPlan === "installments") {
        const detailsRow = document.createElement("tr");
        detailsRow.className = "fee-installment-row";

        const detailsCell = document.createElement("td");
        detailsCell.colSpan = 8;

        detailsCell.appendChild(createInstallmentDetails(fee));
        detailsRow.appendChild(detailsCell);
        assignedFeesBody.appendChild(detailsRow);
      }
    });
  }

  function hasPendingReview(feeId) {
  return paymentRecords.some(payment =>
    payment.feeId === feeId &&
    ["pending", "pending_review"].includes(
      String(payment.status || "").trim().toLowerCase()
    )
  );
}

  function renderFeeOptions() {
  if (!feeSelect) return;

  const previousValue = feeSelect.value;
  feeSelect.replaceChildren();

  const outstandingFees = feeRecords.filter(
    fee => getFeeBalance(fee) > 0
  );

  const payableFees = outstandingFees.filter(
    fee => !hasPendingReview(fee.id)
  );

  const placeholder = document.createElement("option");
  placeholder.value = "";

  placeholder.textContent = payableFees.length
    ? "Select a fee to pay"
    : outstandingFees.length
      ? "Outstanding fees are awaiting review"
      : "No outstanding fees";

  feeSelect.appendChild(placeholder);

  outstandingFees.forEach(fee => {
    const pending = hasPendingReview(fee.id);

    const option = document.createElement("option");
    option.value = fee.id;

    const description =
      fee.feeType || fee.description || "Fee";

    option.textContent = pending
      ? `${description} — Pending review`
      : `${description} — Balance: ${formatAmount(getFeeBalance(fee))}`;

    option.disabled = pending;

    feeSelect.appendChild(option);
  });

  feeSelect.disabled = payableFees.length === 0;

  feeSelect.value = payableFees.some(
    fee => fee.id === previousValue
  ) ? previousValue : "";
}

  function renderInstallmentOptions(fee) {
    if (!installmentGroup || !installmentSelect) return;

    const isInstallmentPlan =
      fee?.paymentPlan === "installments" &&
      Array.isArray(fee.installments);

    installmentGroup.hidden = !isInstallmentPlan;
    installmentSelect.required = Boolean(isInstallmentPlan);
    installmentSelect.replaceChildren();

    if (!isInstallmentPlan) {
      updateAmountLimit();
      return;
    }

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select an installment";
    installmentSelect.appendChild(placeholder);

    const payable = fee.installments.filter(
      (item) => getInstallmentBalance(item) > 0
    );

    payable.forEach((item) => {
      const option = document.createElement("option");
      option.value = String(item.number);
      option.textContent =
        `Installment ${item.number} — Due ${item.dueDate || "—"} — ` +
        `Balance ${formatAmount(getInstallmentBalance(item))}`;

      installmentSelect.appendChild(option);
    });

    installmentSelect.disabled = payable.length === 0;

    if (installmentHelp) {
      installmentHelp.textContent = payable.length
        ? "Choose the installment you are paying. The amount cannot exceed its remaining balance."
        : "No installments are currently outstanding.";
    }

    updateAmountLimit();
  }

  function updateAmountLimit() {
  const fee = getSelectedFee();

  const submitButton = paymentForm?.querySelector(
    'button[type="submit"]'
  );

  if (submitButton) {
    submitButton.disabled =
      isSubmitting ||
      !fee ||
      hasPendingReview(fee.id) ||
      (
        fee.paymentPlan === "installments" &&
        !getSelectedInstallment(fee)
      );
  }

    if (!fee || (fee.paymentPlan === "installments" && !getSelectedInstallment(fee))) {
      amountInput?.removeAttribute("max");
      if (amountInput) amountInput.placeholder = "Select a fee and installment";
      renderUpiQr();
      return;
    }

    const balance = getPayableBalance(fee);

    if (amountInput) {
      const balanceInPaise = Math.round(balance * 100);
      const enteredInPaise = Math.round(
        (Number(amountInput.value) || 0) * 100
      );

      amountInput.max = (balanceInPaise / 100).toFixed(2);
      amountInput.placeholder =
        `Maximum ${(balanceInPaise / 100).toFixed(2)}`;

      if (enteredInPaise > balanceInPaise) {
        amountInput.value = (balanceInPaise / 100).toFixed(2);
      }
    }

    renderUpiQr();
  }

  function renderPayments() {
    if (!tableBody) return;

    const searchTerm = (searchInput?.value || "").trim().toLowerCase();
    const selectedStatus = (statusFilter?.value || "").toLowerCase();

    const filtered = paymentRecords.filter((payment) => {
      const searchable = [
        payment.date,
        payment.description,
        payment.reference,
        payment.status,
        payment.installmentNumber
      ].filter(Boolean).join(" ").toLowerCase();

      return searchable.includes(searchTerm) &&
        (!selectedStatus ||
          String(payment.status || "").toLowerCase() === selectedStatus);
    });

    tableBody.replaceChildren();

    if (!filtered.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 6;
      cell.textContent = paymentRecords.length
        ? "No payments match your search or filter."
        : "Your submitted payments will appear here.";
      row.appendChild(cell);
      tableBody.appendChild(row);
      return;
    }

    filtered.forEach((payment) => {
      const row = document.createElement("tr");

      [
        formatDate(payment.paymentDate || payment.createdAt),
        payment.description || payment.feeType || "Fee payment",
        payment.installmentNumber
          ? `#${payment.installmentNumber}`
          : "—",
        formatAmount(payment.amount),
        payment.transactionReference || "—",
        formatStatus(payment.status)
      ].forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        row.appendChild(cell);
      });

      tableBody.appendChild(row);
    });
  }

  function renderUpiQr() {
    const section = $("student-upi-qr-section");
    const qrContainer = $("student-upi-qr");
    const amountLabel = $("student-upi-qr-amount");

    if (!section || !qrContainer || !amountLabel) return;

    qrContainer.replaceChildren();

    const upiId = upiElement?.textContent?.trim() || "";
    const payeeName = payeeElement?.textContent?.trim() || "";

    if (
      !/^[\w.-]+@[\w.-]+$/.test(upiId) ||
      !payeeName ||
      upiId === "Not configured by your academy"
    ) {
      section.hidden = true;
      return;
    }

    const fee = getSelectedFee();
    const installment = getSelectedInstallment(fee);
    const enteredAmount = Number(amountInput?.value);
    const balance = getPayableBalance(fee);

    const upiUrl = new URL("upi://pay");
    upiUrl.searchParams.set("pa", upiId);
    upiUrl.searchParams.set("pn", payeeName);
    upiUrl.searchParams.set("cu", "INR");

    if (
      fee &&
      (fee.paymentPlan !== "installments" || installment) &&
      Number.isFinite(enteredAmount) &&
      enteredAmount > 0 &&
      enteredAmount <= balance
    ) {
      upiUrl.searchParams.set("am", enteredAmount.toFixed(2));

      const note = installment
        ? `${fee.feeType || "Fee"} installment ${installment.number}`
        : fee.feeType || fee.description || "Fee payment";

      upiUrl.searchParams.set("tn", note);
      amountLabel.textContent = `Amount: ${formatAmount(enteredAmount)}`;
    } else {
      amountLabel.textContent =
        "Select a fee, select an installment if applicable, and enter an amount.";
    }

    const image = document.createElement("img");
    image.alt = "UPI payment QR code";
    image.width = 220;
    image.height = 220;
    image.style.display = "block";
    image.style.margin = "12px 0";
    image.src =
      "https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=" +
      encodeURIComponent(upiUrl.toString());

    image.onerror = () => {
      qrContainer.replaceChildren();
      const errorText = document.createElement("p");
      errorText.textContent =
        "QR code could not be loaded. Check your internet connection.";
      qrContainer.appendChild(errorText);
    };

    qrContainer.appendChild(image);
    section.hidden = false;
  }

async function loadStudentData(user) {
    currentUser = user;

    const profileSnapshot = await getDoc(doc(db, "users", user.uid));

    if (!profileSnapshot.exists()) {
      throw new Error("Your student profile was not found.");
    }

    studentProfile = profileSnapshot.data();

    if (studentProfile.role !== "student" || studentProfile.isActive !== true) {
      throw new Error("Your account is not an active student account.");
    }

    academyId = studentProfile.academyId;

    if (!academyId) {
      throw new Error("Your account is not linked to an academy.");
    }

    // Load payment history first so paymentRecords is populated before rendering assigned fees
    await loadAcademyPaymentDetails();
    await loadPaymentHistory();
    await loadFees();
  }

  async function loadAcademyPaymentDetails() {
    if (!academyId) return;

    setText(upiElement, "Not configured by your academy");
    setText(payeeElement, "Not configured by your academy");

    const snapshot = await getDoc(doc(db, "academies", academyId));
    if (!snapshot.exists()) return;

    const settings = snapshot.data().settings?.payment || {};

    setText(upiElement, settings.upiId || "Not configured by your academy");
    setText(payeeElement, settings.payeeName || "Not configured by your academy");

    renderUpiQr();
  }

  async function loadFees() {
    const feesQuery = query(
      collection(db, "fees"),
      where("academyId", "==", academyId),
      where("studentId", "==", currentUser.uid)
    );

    const snapshot = await getDocs(feesQuery);

    feeRecords = snapshot.docs.map((feeDoc) => ({
      id: feeDoc.id,
      ...feeDoc.data()
    }));

    updateSummary();
    renderAssignedFees();
    renderFeeOptions();
    renderUpcomingDue();

    if (feeSelect.value) {
      renderInstallmentOptions(getSelectedFee());
    } else {
      updateAmountLimit();
    }
  }

  async function loadPaymentHistory() {
    const historyQuery = query(
      collection(db, "paymentSubmissions"),
      where("academyId", "==", academyId),
      where("studentId", "==", currentUser.uid)
    );

    const snapshot = await getDocsFromServer(historyQuery);

    paymentRecords = snapshot.docs.map((paymentDoc) => {
      const payment = paymentDoc.data();

      return {
        id: paymentDoc.id,
        ...payment,
        date: formatDate(payment.paymentDate || payment.createdAt),
        description: payment.description || payment.feeType || "Fee payment",
        reference: payment.transactionReference || ""
      };
    });

    renderPayments();
  }

  async function submitPayment(event) {
    event.preventDefault();

    if (isSubmitting || !currentUser || !studentProfile || !academyId) return;

    const fee = getSelectedFee();
    const installment = getSelectedInstallment(fee);
    const amount = Number(amountInput?.value);
    const method = methodSelect?.value || "";
    const reference = referenceInput?.value.trim() || "";
    const paymentDate = dateInput?.value || "";

    if (!fee) {
      showMessage("Select a fee before submitting payment details.", "error");
      return;
    }

    if (fee.paymentPlan === "installments" && !installment) {
      showMessage("Select an outstanding installment.", "error");
      return;
    }

    const balance = getPayableBalance(fee);

    if (!Number.isFinite(amount) || amount <= 0) {
      showMessage("Enter a valid payment amount greater than zero.", "error");
      return;
    }

    const amountInPaise = Math.round(amount * 100);
    const balanceInPaise = Math.round(balance * 100);

    if (amountInPaise > balanceInPaise) {
      showMessage(
        `The amount cannot exceed the selected balance of ${formatAmount(balance)}.`,
        "error"
      );
      return;
    }

    if (!["upi", "bank-transfer", "other"].includes(method)) {
      showMessage("Select a valid payment method.", "error");
      return;
    }

    if (!reference) {
      showMessage("Enter the transaction reference.", "error");
      return;
    }

    if (!paymentDate) {
      showMessage("Select the date you made the payment.", "error");
      return;
    }

    const duplicateReference = paymentRecords.some((payment) =>
      String(payment.transactionReference || "").trim().toLowerCase() ===
      reference.toLowerCase()
    );

    if (duplicateReference) {
      showMessage(
        "This transaction reference is already in your payment history.",
        "error"
      );
      return;
    }

    isSubmitting = true;
    const submitButton = paymentForm.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;

    try {
  // Check the latest payment status from Firestore.
  await loadPaymentHistory();

  if (hasPendingReview(fee.id)) {
    renderAssignedFees();
    renderFeeOptions();
    renderInstallmentOptions(getSelectedFee());

    showMessage(
      "A payment request for this fee is already pending admin review. Please wait until it has been reviewed.",
      "error"
    );

    return;
  }

  const payload = {
        academyId,
        studentId: currentUser.uid,
        studentName:
          studentProfile.fullName ||
          studentProfile.name ||
          currentUser.email ||
          "Student",
        feeId: fee.id,
        feeType: fee.feeType || fee.description || "Fee",
        amount,
        method,
        transactionReference: reference,
        paymentDate,
        status: "pending_review",
        createdAt: serverTimestamp()
      };

      if (installment) {
        payload.installmentNumber = Number(installment.number);
        payload.installmentDueDate = installment.dueDate || "";
      }

      const submissionRef = await addDoc(
  collection(db, "paymentSubmissions"),
  payload
);

paymentRecords.push({
  ...payload,
  id: submissionRef.id,
  date: formatDate(paymentDate),
  description: payload.feeType,
  reference
});

paymentForm.reset();

renderPayments();
renderAssignedFees();
renderFeeOptions();
renderInstallmentOptions(getSelectedFee());

showMessage(
  "Payment details submitted successfully. You cannot submit another request for this fee until the academy reviews it.",
  "success"
);

try {
  await loadPaymentHistory();
  await loadFees();
} catch (refreshError) {
  console.error("Payment records refresh failed:", refreshError);
}
    } catch (error) {
      console.error("Payment submission failed:", error);

      showMessage(
        error.code === "permission-denied"
          ? "Firebase denied this submission. Check paymentSubmissions and fees rules."
          : "Could not submit payment details. Check your connection and try again.",
        "error"
      );
    } finally {
      isSubmitting = false;
      if (submitButton) submitButton.disabled = false;
      updateAmountLimit();
    }
  }

  searchInput?.addEventListener("input", renderPayments);
  statusFilter?.addEventListener("change", renderPayments);

  feeSelect?.addEventListener("change", () => {
    renderInstallmentOptions(getSelectedFee());
  });

  installmentSelect?.addEventListener("change", updateAmountLimit);
  amountInput?.addEventListener("input", updateAmountLimit);

  paymentForm?.addEventListener("submit", submitPayment);

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      showMessage("Sign in to view your fees and payment history.", "error");
      return;
    }

    try {
      showMessage("Loading your fees and payment details...");
      await loadStudentData(user);
      showMessage("");
      activateTab("panel-assigned");
    } catch (error) {
      console.error("Could not load student payment data:", error);

      showMessage(
        error.code === "permission-denied"
          ? "Firebase denied access. Check users, fees, academies and paymentSubmissions rules."
          : error.message || "Could not load your payment details.",
        "error"
      );
    }
  });
});