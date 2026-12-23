import { auth, db } from "./firebase-config.js";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
  runTransaction,
  getDocsFromServer,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

import { onAuthStateChanged } from
  "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

(() => {
  "use strict";

  const $ = id => document.getElementById(id);

  const currency = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  });

  let academyId = "";
  let adminUid = "";
  let students = [];
  let fees = [];
  let payments = [];
  let busy = false;

  const assignmentForm = $("fee-assignment-form");
  const studentSelect = $("fee-student");
  const groupContainer = $("fee-group-students-container");
  const useCommonCheckbox = $("fee-use-common-amount");
  const commonAmountGroup = $("common-amount-group");
  const commonAmountInput = $("fee-common-amount");
  const groupAmounts = $("group-student-amounts");
  const assignmentMode = $("fee-assignment-mode");
  const paymentPlan = $("fee-payment-plan");

  const paymentBody = $("payment-approvals-table-body");
  const pendingPaymentBody = $("pending-payments-table-body");
  const feeBody = $("fee-records-table-body");
  const todaysDueBody = $("todays-due-table-body");
  const dueMissBody = $("due-miss-table-body");
  const message = $("fees-message");

  const isPendingReview = status => {
    const normalized = String(status || "").trim().toLowerCase();
    return normalized === "pending" || normalized === "pending_review";
  };

  function showMessage(text, type = "info") {
    if (!message) return;

    message.textContent = text;
    message.className = `form-message ${type}`;
    message.hidden = false;

    message.setAttribute(
      "role",
      type === "error" ? "alert" : "status"
    );
  }

  function money(value) {
    return currency.format(Number(value) || 0);
  }

  function studentName(student) {
    return student.fullName ||
      student.name ||
      student.email ||
      student.id;
  }

  function dateValue(value) {
    if (!value) return 0;

    if (typeof value.toMillis === "function") {
      return value.toMillis();
    }

    if (typeof value.toDate === "function") {
      return value.toDate().getTime();
    }

    if (value instanceof Date) {
      return value.getTime();
    }

    const parsed = new Date(value).getTime();

    return Number.isFinite(parsed) ? parsed : 0;
  }

  function formatDate(value) {
    const timestamp = dateValue(value);

    if (!timestamp) return "—";

    return new Date(timestamp).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short"
    });
  }

  function setBusy(value) {
    busy = value;

    document.querySelectorAll(
      "[data-fees-action], #fee-assignment-form button"
    ).forEach(button => {
      button.disabled = value;
    });
  }

  function makeCell(value) {
    const td = document.createElement("td");
    td.textContent = String(value ?? "—");
    return td;
  }

  function setSelectOptions(select, options, placeholder) {
    if (!select) return;

    select.replaceChildren();

    const first = document.createElement("option");

    first.value = "";
    first.textContent = placeholder;

    select.appendChild(first);

    options.forEach(item => {
      const option = document.createElement("option");

      option.value = item.id;
      option.textContent = studentName(item);

      select.appendChild(option);
    });
  }

  // -----------------------------------------------
  // TAB MANAGEMENT
  // -----------------------------------------------

  function activateTab(panelId) {
    document.querySelectorAll("[data-fee-tab]").forEach(button => {
      const active = button.dataset.feeTab === panelId;

      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });

    document.querySelectorAll(".fee-tab-panel").forEach(panel => {
      panel.hidden = panel.id !== panelId;
    });
  }

  document.querySelectorAll("[data-fee-tab]").forEach(button => {
    button.addEventListener("click", () => {
      activateTab(button.dataset.feeTab);
    });
  });

  // -----------------------------------------------
  // DATE AND INSTALLMENT CALCULATION
  // -----------------------------------------------

  function dateFromInput(value) {
    if (!value) return null;

    const parts = value.split("-").map(Number);

    if (
      parts.length !== 3 ||
      parts.some(part => !Number.isFinite(part))
    ) {
      return null;
    }

    const date = new Date(
      parts[0],
      parts[1] - 1,
      parts[2],
      12
    );

    return Number.isNaN(date.getTime()) ||
      dateToInput(date) !== value
      ? null
      : date;
  }

  function dateToInput(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
  }

  function addMonthsKeepingDay(date, months) {
    const day = date.getDate();

    const result = new Date(
      date.getFullYear(),
      date.getMonth() + months,
      1,
      12
    );

    const lastDay = new Date(
      result.getFullYear(),
      result.getMonth() + 1,
      0,
      12
    ).getDate();

    result.setDate(Math.min(day, lastDay));

    return result;
  }

  function buildInstallmentSchedule(totalAmount) {
    validAmount(totalAmount);

    const count = Number($("fee-installment-count")?.value);
    const frequency = $("fee-installment-frequency")?.value;

    const firstDate = dateFromInput(
      $("fee-first-installment-date")?.value
    );

    if (!Number.isInteger(count) || count < 2 || count > 36) {
      throw new Error(
        "Installment count must be between 2 and 36."
      );
    }

    if (!["weekly", "monthly"].includes(frequency)) {
      throw new Error(
        "Select weekly or monthly installment frequency."
      );
    }

    if (!firstDate) {
      throw new Error(
        "Choose the first installment date."
      );
    }

    if (Math.round(totalAmount * 100) < count) {
      throw new Error(
        "Each installment must be at least ₹0.01."
      );
    }

    const schedule = [];

    const baseAmount =
      Math.floor(
        Math.round(totalAmount * 100) / count
      ) / 100;

    let allocated = 0;

    for (let index = 0; index < count; index += 1) {
      let dueDate;

      if (frequency === "weekly") {
        dueDate = new Date(firstDate);
        dueDate.setDate(dueDate.getDate() + index * 7);
      } else {
        dueDate = addMonthsKeepingDay(firstDate, index);
      }

      const amount = index === count - 1
        ? Math.round((totalAmount - allocated) * 100) / 100
        : baseAmount;

      allocated =
        Math.round((allocated + amount) * 100) / 100;

      schedule.push({
        number: index + 1,
        amount,
        amountPaid: 0,
        dueDate: dateToInput(dueDate),
        status: "pending"
      });
    }

    if (
      Math.round(allocated * 100) !==
      Math.round(totalAmount * 100)
    ) {
      throw new Error(
        "Installment amounts do not equal the total fee."
      );
    }

    return schedule;
  }

  function renderSchedulePreview() {
    const preview = $("installment-schedule-preview");

    if (!preview) return;

    preview.replaceChildren();

    const calculated = $("fee-calculated-due-date");
    calculated.textContent = "";

    if (paymentPlan?.value !== "installments") return;

    try {
      const dates = buildInstallmentSchedule(36);

      calculated.textContent =
        "Final due date: " + dates.at(-1).dueDate;

    } catch (error) {
      calculated.textContent = error.message;
    }

    const mode = assignmentMode?.value || "individual";
    const useCommon = useCommonCheckbox?.checked || false;

    let amount = 0;

    if (mode === "individual") {
      amount = Number($("fee-individual-amount")?.value);

    } else if (useCommon) {
      amount = Number(commonAmountInput?.value);

    } else {
      amount = Number(
        groupAmounts?.querySelector("[data-student-amount]")?.value
      );
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      preview.textContent =
        "Enter a fee amount to preview its schedule.";
      return;
    }

    try {
      const schedule = buildInstallmentSchedule(amount);
      const table = document.createElement("table");
      const thead = document.createElement("thead");
      const headerRow = document.createElement("tr");

      ["Installment", "Due date", "Amount"].forEach(heading => {
        const th = document.createElement("th");
        th.textContent = heading;
        headerRow.appendChild(th);
      });

      thead.appendChild(headerRow);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");

      schedule.forEach(item => {
        const row = document.createElement("tr");

        row.appendChild(makeCell(item.number));
        row.appendChild(makeCell(item.dueDate));
        row.appendChild(makeCell(money(item.amount)));

        tbody.appendChild(row);
      });

      table.appendChild(tbody);
      preview.appendChild(table);

    } catch (error) {
      preview.textContent = error.message;
    }
  }

  function updatePlanVisibility() {
    const isInstallmentPlan =
      paymentPlan?.value === "installments";

    const fields = $("installment-plan-fields");

    if (fields) {
      fields.hidden = !isInstallmentPlan;
    }

    $("fee-final-due-group").hidden = isInstallmentPlan;
    $("fee-due-date").required = !isInstallmentPlan;
    $("fee-due-date").disabled = isInstallmentPlan;

    [
      $("fee-installment-count"),
      $("fee-installment-frequency"),
      $("fee-first-installment-date")

    ].forEach(field => {
      if (field) {
        field.required = isInstallmentPlan;
        field.disabled = !isInstallmentPlan;
      }
    });

    renderSchedulePreview();
  }

  // -----------------------------------------------
  // INDIVIDUAL AND GROUP FEE ASSIGNMENT
  // -----------------------------------------------

  function renderGroupAmounts() {
    if (!groupAmounts || !groupContainer) return;

    const useCommon = useCommonCheckbox?.checked || false;

    if (commonAmountGroup) {
      commonAmountGroup.hidden = !useCommon;
    }

    if (commonAmountInput) {
      commonAmountInput.required =
        useCommon && assignmentMode.value === "group";

      commonAmountInput.disabled =
        !commonAmountInput.required;
    }

    const checkedBoxes = groupContainer.querySelectorAll(
      'input[name="groupStudentCheckbox"]:checked'
    );

    const selectedIds = Array.from(checkedBoxes)
      .map(cb => cb.value)
      .filter(Boolean);

    const previous = new Map(
      Array.from(
        groupAmounts.querySelectorAll("[data-student-amount]")
      ).map(input => [
        input.dataset.studentAmount,
        input.value
      ])
    );

    groupAmounts.replaceChildren();

    if (!selectedIds.length) {
      groupAmounts.textContent =
        "Select students to enter their individual amounts.";

      renderSchedulePreview();
      return;
    }

    if (useCommon) {
      renderSchedulePreview();
      return;
    }

    selectedIds.forEach(id => {
      const student = students.find(item => item.id === id);

      if (!student) return;

      const row = document.createElement("div");
      row.className = "form-group";

      const label = document.createElement("label");
      label.textContent = `${studentName(student)} — amount (₹)`;

      const input = document.createElement("input");

      input.type = "number";
      input.min = "0.01";
      input.step = "0.01";

      input.required = assignmentMode.value === "group";
      input.disabled = assignmentMode.value !== "group";

      input.dataset.studentAmount = id;
      input.id = `group-amount-${id}`;
      input.value = previous.get(id) || "";

      input.addEventListener("input", renderSchedulePreview);

      label.htmlFor = input.id;

      row.append(label, input);
      groupAmounts.appendChild(row);
    });

    renderSchedulePreview();
  }

  function updateModeVisibility() {
    const mode = assignmentMode?.value || "individual";

    const individual = $("individual-fee-fields");
    const group = $("group-fee-fields");

    if (individual) {
      individual.hidden = mode !== "individual";
    }

    if (group) {
      group.hidden = mode !== "group";
    }

    if (studentSelect) {
      studentSelect.required = mode === "individual";
      studentSelect.disabled = mode !== "individual";
    }

    const individualAmount = $("fee-individual-amount");

    if (individualAmount) {
      individualAmount.required = mode === "individual";
      individualAmount.disabled = mode !== "individual";
    }

    group?.querySelectorAll("input").forEach(input => {
      input.disabled = mode !== "group";
    });

    renderGroupAmounts();
    renderSchedulePreview();
  }

  async function loadStudents() {
    const q = query(
      collection(db, "users"),
      where("academyId", "==", academyId),
      where("role", "==", "student"),
      where("isActive", "==", true)
    );

    const snapshot = await getDocs(q);

    students = snapshot.docs.map(item => ({
      id: item.id,
      ...item.data()

    })).sort((a, b) =>
      studentName(a).localeCompare(studentName(b))
    );

    setSelectOptions(studentSelect, students, "Choose a student");

    renderGroupStudentCheckboxes();
    refreshStudentFilter();
    renderGroupAmounts();
  }

  function renderGroupStudentCheckboxes() {
    if (!groupContainer) return;

    groupContainer.replaceChildren();

    if (!students.length) {
      const empty = document.createElement("span");

      empty.style.cssText =
        "color:#64748b;font-size:13px;";

      empty.textContent = "No active students available.";

      groupContainer.appendChild(empty);
      return;
    }

    students.forEach(student => {
      const wrapper = document.createElement("label");

      wrapper.style.cssText =
        "display:flex;align-items:center;gap:8px;" +
        "font-size:13px;color:#334155;cursor:pointer;";

      const checkbox = document.createElement("input");

      checkbox.type = "checkbox";
      checkbox.name = "groupStudentCheckbox";
      checkbox.value = student.id;

      checkbox.addEventListener("change", renderGroupAmounts);

      const textSpan = document.createElement("span");
      textSpan.textContent = studentName(student);

      wrapper.append(checkbox, textSpan);
      groupContainer.append(wrapper);
    });
  }

  function buildFeePayload(
    student,
    amount,
    feeType,
    description,
    dueDate,
    schedule
  ) {
    return {
      academyId,
      studentId: student.id,
      studentName: studentName(student),
      feeType,
      description,
      amount,
      amountPaid: 0,
      dueDate,

      paymentPlan: schedule
        ? "installments"
        : "full",

      installmentFrequency: schedule
        ? $("fee-installment-frequency").value
        : null,

      installmentCount: schedule
        ? schedule.length
        : 0,

      installments: schedule || [],

      status: "pending",
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
  }

  async function assignFees(event) {
    event.preventDefault();

    if (
      busy ||
      !academyId ||
      !adminUid ||
      !assignmentForm.reportValidity()
    ) return;

    const mode = assignmentMode.value;
    const feeType = $("fee-type").value.trim();
    const description = $("fee-description").value.trim();
    const dueDate = $("fee-due-date").value;

    if (
      !feeType ||
      (paymentPlan.value !== "installments" && !dueDate)
    ) {
      showMessage(
        "Enter a fee type and the required due date.",
        "error"
      );
      return;
    }

    let assignments = [];

    if (mode === "individual") {
      const student = students.find(
        item => item.id === studentSelect.value
      );

      const amount = Number(
        $("fee-individual-amount").value
      );

      if (!student || !Number.isFinite(amount) || amount <= 0) {
        showMessage(
          "Choose a student and enter a positive amount.",
          "error"
        );
        return;
      }

      assignments = [{ student, amount }];

    } else {
      const checkedBoxes = groupContainer.querySelectorAll(
        'input[name="groupStudentCheckbox"]:checked'
      );

      const selectedIds = Array.from(checkedBoxes)
        .map(cb => cb.value)
        .filter(Boolean);

      if (!selectedIds.length) {
        showMessage("Select at least one student.", "error");
        return;
      }

      const useCommon = useCommonCheckbox?.checked || false;
      const commonAmt = Number(commonAmountInput?.value);

      if (
        useCommon &&
        (!Number.isFinite(commonAmt) || commonAmt <= 0)
      ) {
        showMessage(
          "Enter a valid common fee amount.",
          "error"
        );
        return;
      }

      assignments = selectedIds.map(id => {
        const student = students.find(item => item.id === id);

        let amount = 0;

        if (useCommon) {
          amount = commonAmt;

        } else {
          const input = groupAmounts.querySelector(
            `[data-student-amount="${CSS.escape(id)}"]`
          );

          amount = Number(input?.value);
        }

        return { student, amount };
      });

      if (
        assignments.some(item =>
          !item.student ||
          !Number.isFinite(item.amount) ||
          item.amount <= 0
        )
      ) {
        showMessage(
          "Enter a valid amount for every selected student.",
          "error"
        );
        return;
      }
    }

    const useInstallments =
      paymentPlan?.value === "installments";

    const schedules = new Map();

    try {
      assignments.forEach(item => validAmount(item.amount));

      if (!useInstallments) validDate(dueDate);

      if (useInstallments) {
        for (const item of assignments) {
          schedules.set(
            item.student.id,
            buildInstallmentSchedule(item.amount)
          );
        }
      }

    } catch (error) {
      showMessage(error.message, "error");
      return;
    }

    setBusy(true);

    try {
      if (assignments.length > 500) {
        throw new Error(
          "Assign fees to at most 500 students at once."
        );
      }

      const batch = writeBatch(db);

      assignments.forEach(({ student, amount }) => {
        const feeRef = doc(collection(db, "fees"));
        const schedule = schedules.get(student.id) || null;

        const finalDueDate =
          schedule?.at(-1).dueDate || dueDate;

        batch.set(
          feeRef,
          buildFeePayload(
            student,
            amount,
            feeType,
            description,
            finalDueDate,
            schedule
          )
        );
      });

      await batch.commit();

      assignmentForm.reset();

      updateModeVisibility();
      updatePlanVisibility();
      renderGroupAmounts();

      try {
        await reloadRecords();

        showMessage(
          `${assignments.length} fee assignment(s) created successfully.`,
          "success"
        );

      } catch (error) {
        console.error("Fee records refresh failed:", error);

        showMessage(
          "Fees created. Refresh the page to see updated records.",
          "info"
        );
      }

    } catch (error) {
      console.error("Fee assignment failed:", error);

      showMessage(
        error.code === "permission-denied"
          ? "Firestore denied this fee assignment. Check the fees collection rules."
          : error.message || "Could not assign fees. Please try again.",
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  // -----------------------------------------------
  // AMOUNT VALIDATION AND STATUS MANAGEMENT
  // -----------------------------------------------

  const cents = value =>
    Math.round(Number(value) * 100);

  const rupees = value =>
    value / 100;

  const feeStatus = (paid, total) =>
    paid >= total
      ? "paid"
      : paid > 0
        ? "partial"
        : "pending";

  const statusLabel = status => ({
    pending: "Assigned / unpaid",
    unpaid: "Assigned / unpaid",
    partial: "Partially paid",
    paid: "Paid",
    pending_review: "Pending review",
    approved: "Approved",
    rejected: "Rejected",
    refunded: "Refunded"
  })[status] || status || "—";

  function paymentStatusLabel(status) {
    return isPendingReview(status)
      ? "Pending review"
      : statusLabel(status);
  }

  function validAmount(value) {
    const number = Number(value);

    if (
      !Number.isFinite(number) ||
      number <= 0 ||
      !Number.isSafeInteger(cents(number)) ||
      Math.abs(number * 100 - cents(number)) > 0.00001
    ) {
      throw new Error(
        "Enter a positive amount with no more than two decimal places."
      );
    }

    return cents(number);
  }

  function validDate(value) {
    const date = dateFromInput(value);

    if (!date || dateToInput(date) !== value) {
      throw new Error(
        "Select a valid due/payment date."
      );
    }

    return value;
  }

  // -----------------------------------------------
  // LOAD RECORDS
  // -----------------------------------------------

  function refreshStudentFilter() {
    const select = $("fee-record-student-filter");

    if (!select) return;

    const previous = select.value;

    const all = new Map(
      students.map(student => [student.id, student])
    );

    [...fees, ...payments].forEach(record => {
      if (record.studentId && !all.has(record.studentId)) {
        all.set(record.studentId, {
          id: record.studentId,
          fullName: record.studentName || record.studentId
        });
      }
    });

    setSelectOptions(
      select,
      [...all.values()].sort((a, b) =>
        studentName(a).localeCompare(studentName(b))
      ),
      "All students"
    );

    if (all.has(previous)) {
      select.value = previous;
    }
  }

  async function reloadRecords() {
    const [feeSnapshot, paymentSnapshot] = await Promise.all([

      getDocsFromServer(
        query(
          collection(db, "fees"),
          where("academyId", "==", academyId)
        )
      ),

      getDocsFromServer(
        query(
          collection(db, "paymentSubmissions"),
          where("academyId", "==", academyId)
        )
      )
    ]);

    fees = feeSnapshot.docs.map(item => ({
      ...item.data(),
      id: item.id
    }));

    payments = paymentSnapshot.docs.map(item => ({
      ...item.data(),
      id: item.id
    }));

    refreshStudentFilter();
    renderAll();
  }

  function renderAll() {
    renderFees();
    renderPayments();
    renderPendingPayments();
    renderTodaysDuePayments();
    renderDueMissPayments();
    updateSummary();
  }

  // -----------------------------------------------
  // FINANCIAL OVERVIEW
  // -----------------------------------------------

  function updateSummary() {
    const totalAssigned = fees.reduce(
      (sum, fee) => sum + (Number(fee.amount) || 0),
      0
    );

    const totalPaid = fees.reduce(
      (sum, fee) => sum + (Number(fee.amountPaid) || 0),
      0
    );

    const pending = payments.filter(
      payment => isPendingReview(payment.status)
    );

    const rejected = payments.filter(
      payment => payment.status === "rejected"
    );

    const pendingAmount = pending.reduce(
      (sum, payment) => sum + (Number(payment.amount) || 0),
      0
    );

    const rejectedAmount = rejected.reduce(
      (sum, payment) => sum + (Number(payment.amount) || 0),
      0
    );

    const values = {
      "total-fees-assigned": money(totalAssigned),

      "total-fees-collected": money(totalPaid),

      "total-fees-outstanding": money(
        Math.max(0, totalAssigned - totalPaid)
      ),

      "pending-review-amount": money(pendingAmount),

      "rejected-payment-amount": money(rejectedAmount),

      "pending-approvals-count": String(pending.length),

      "pending-review-box-count": String(pending.length),

      "rejected-payments-count": String(rejected.length)
    };

    Object.entries(values).forEach(([id, value]) => {
      if ($(id)) {
        $(id).textContent = value;
      }
    });
  }

  // -----------------------------------------------
  // TABLE FUNCTIONS
  // -----------------------------------------------

  function emptyRow(body, columns, text) {
    const row = document.createElement("tr");
    const cell = makeCell(text);

    cell.colSpan = columns;

    row.appendChild(cell);
    body.appendChild(row);
  }

  function addRow(body, values) {
    const row = document.createElement("tr");

    values.forEach(value => {
      row.appendChild(makeCell(value));
    });

    body.appendChild(row);

    return row;
  }

  function hasPending(fee, installmentNumber = null) {
    return payments.some(payment =>
      payment.feeId === fee.id &&
      payment.studentId === fee.studentId &&
      isPendingReview(payment.status) &&
      (
        installmentNumber === null ||
        Number(payment.installmentNumber) === Number(installmentNumber)
      )
    );
  }

  function actualStatus(fee, installment = null) {
    const record = installment || fee;

    const state = feeStatus(
      cents(record.amountPaid || 0),
      cents(record.amount || 0)
    );

    return statusLabel(state) +
      (
        hasPending(
          fee,
          installment ? installment.number : null
        )
          ? " · Pending review"
          : ""
      );
  }

  function effectiveDueDate(fee) {
    if (
      fee.paymentPlan === "installments" &&
      fee.installments?.length
    ) {
      return fee.installments
        .map(item => item.dueDate)
        .filter(Boolean)
        .sort()
        .at(-1) || fee.dueDate;
    }

    return fee.dueDate;
  }

  // -----------------------------------------------
  // TODAY'S DUE AND OVERDUE PAYMENTS
  // -----------------------------------------------

  function renderDueList(body, searchId, overdue) {
    body.replaceChildren();

    const today = dateToInput(new Date());

    const term = ($(searchId)?.value || "")
      .trim()
      .toLowerCase();

    const items = [];

    fees.forEach(fee => {
      if (
        cents(fee.amount || 0) <=
        cents(fee.amountPaid || 0)
      ) return;

      const installmentPlan =
        fee.paymentPlan === "installments" &&
        fee.installments?.length;

      const entries = installmentPlan
        ? fee.installments
        : [fee];

      entries.forEach(entry => {
        const balance =
          cents(entry.amount || 0) -
          cents(entry.amountPaid || 0);

        const date = entry.dueDate;

        if (
          balance <= 0 ||
          !date ||
          !(overdue ? date < today : date === today)
        ) return;

        const type =
          (fee.feeType || "General") +
          (
            installmentPlan
              ? ` (Inst. #${entry.number})`
              : ""
          );

        if (
          !(fee.studentName + " " + type)
            .toLowerCase()
            .includes(term)
        ) return;

        items.push({
          date,

          values: [
            fee.studentName || "—",
            type,
            money(entry.amount),
            money(entry.amountPaid),
            money(rupees(balance)),
            date,
            installmentPlan ? "Installment" : "One-time",

            (overdue ? "Overdue · " : "") +
            actualStatus(
              fee,
              installmentPlan ? entry : null
            )
          ]
        });
      });
    });

    items.sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    items.forEach(item => {
      addRow(body, item.values);
    });

    if (!items.length) {
      emptyRow(
        body,
        8,
        overdue
          ? "No overdue payments."
          : "No outstanding payments due today."
      );
    }
  }

  function renderTodaysDuePayments() {
    renderDueList(
      todaysDueBody,
      "todays-due-search",
      false
    );
  }

  function renderDueMissPayments() {
    renderDueList(
      dueMissBody,
      "due-miss-search",
      true
    );
  }

  // -----------------------------------------------
  // STUDENT-WISE INSTALLMENT DETAILS
  // -----------------------------------------------

  function createInstallmentDetails(fee) {
    const wrapper = document.createElement("div");
    wrapper.className = "fee-installment-details";

    const heading = document.createElement("h4");
    heading.textContent = "Installment Schedule";

    const container = document.createElement("div");
    container.className = "table-container";

    const table = document.createElement("table");
    table.className = "data-table";

    const head = document.createElement("thead");
    const tr = document.createElement("tr");

    [
      "Installment",
      "Due date",
      "Scheduled",
      "Paid",
      "Balance",
      "Status"

    ].forEach(label => {
      const th = document.createElement("th");

      th.textContent = label;
      tr.appendChild(th);
    });

    head.appendChild(tr);

    const body = document.createElement("tbody");

    fee.installments.forEach(item => {
      addRow(body, [

        item.number,

        item.dueDate,

        money(item.amount),

        money(item.amountPaid),

        money(
          rupees(
            Math.max(
              0,
              cents(item.amount) -
              cents(item.amountPaid || 0)
            )
          )
        ),

        actualStatus(fee, item)
      ]);
    });

    table.append(head, body);
    container.appendChild(table);
    wrapper.append(heading, container);

    return wrapper;
  }

  function selectedStudent(record) {
    const studentId = $("fee-record-student-filter").value;

    return !studentId || record.studentId === studentId;
  }

  // -----------------------------------------------
  // ACTION BUTTONS
  // -----------------------------------------------

  function actionCell(actions) {
    const cell = document.createElement("td");
    cell.className = "fee-action-cell";

    actions.forEach(({ action, label, id, status }) => {
      const button = document.createElement("button");

      button.type = "button";

      button.className =
        "btn btn-secondary" +
        (
          action.startsWith("delete")
            ? " fee-delete-button"
            : ""
        );

      button.textContent = label;

      button.dataset.feesAction = action;
      button.dataset.recordId = id;

      if (status) {
        button.dataset.nextStatus = status;
      }

      button.disabled = busy;

      cell.appendChild(button);
    });

    return cell;
  }

  // -----------------------------------------------
  // NEW COMBINED FEE RECORDS TABLE
  // -----------------------------------------------

  function renderFees() {
    feeBody.replaceChildren();

    const studentId = $("fee-record-student-filter").value;

    const studentWise = Boolean(studentId);

    const term = $("fee-record-search").value
      .trim()
      .toLowerCase();

    const filter = $("fee-record-status").value;

    // ---------------------------------------------
    // SEARCH AND STATUS FILTER
    // ---------------------------------------------

    function matches(fee, installment = null) {

      const record = installment || fee;

      const state = feeStatus(
        cents(record.amountPaid || 0),
        cents(record.amount || 0)
      );

      const matchesStatus =
        filter === "all" ||
        (
          filter === "pending_review"

            ? hasPending(
                fee,
                installment ? installment.number : null
              )

            : state === filter
        );

      const searchable = [

        fee.studentName,

        fee.feeType,

        fee.description,

        actualStatus(fee, installment),

        installment
          ? "Installment " + installment.number
          : fee.paymentPlan,

        installment?.dueDate || effectiveDueDate(fee)

      ].join(" ").toLowerCase();

      return matchesStatus && searchable.includes(term);
    }

    // ---------------------------------------------
    // COMMON TABLE ROW
    // ---------------------------------------------

    function addFeeRow(
      fee,
      installment = null,
      firstInPlan = false
    ) {

      const record = installment || fee;

      const installmentPlan =
        fee.paymentPlan === "installments";

      const balance = Math.max(
        0,
        cents(record.amount || 0) -
        cents(record.amountPaid || 0)
      );

      const planLabel = installment

        ? "Installment " +
          installment.number +
          " / " +
          fee.installments.length

        : installmentPlan

          ? (
              fee.installments?.length

                ? "Installments (" +
                  fee.installments.length + ")"

                : "Installments (schedule unavailable)"
            )

          : "One-time payment";

      const row = addRow(feeBody, [

        fee.studentName || "—",

        fee.feeType || "General",

        money(record.amount),

        money(record.amountPaid),

        money(rupees(balance)),

        (
          installment
            ? installment.dueDate
            : effectiveDueDate(fee)
        ) || "—",

        planLabel,

        actualStatus(fee, installment) +
          (
            fee.feeDeleteToken
              ? " · Deletion paused"
              : ""
          )
      ]);

      if (installment) {

        row.classList.add("fee-flat-installment");

        if (firstInPlan) {
          row.classList.add("fee-plan-start");
        }
      }

      // Existing actions target the complete assigned fee.

      row.appendChild(
        actionCell([

          {
            action: "edit-fee",

            label: installment
              ? "Edit plan"
              : "Edit",

            id: fee.id
          },

          {
            action: "delete-fee",

            label: fee.feeDeleteToken

              ? "Retry Delete"

              : installment

                ? "Delete fee"

                : "Delete",

            id: fee.id
          },

          ...(
            fee.feeDeleteToken

              ? [{
                  action: "cancel-delete",
                  label: "Cancel Deletion",
                  id: fee.id
                }]

              : []
          )
        ])
      );
    }

    // ---------------------------------------------
    // FILTER STUDENT RECORDS
    // ---------------------------------------------

    const visibleFees = fees

      .filter(fee =>
        !studentId || fee.studentId === studentId
      )

      .sort((a, b) =>
        dateValue(b.createdAt) -
        dateValue(a.createdAt)
      );

    visibleFees.forEach(fee => {

      const installments =

        fee.paymentPlan === "installments" &&
        Array.isArray(fee.installments)

          ? fee.installments

          : [];

      // -------------------------------------------
      // ALL STUDENTS VIEW
      // Show individual installments only.
      // Do not show the main installment fee record.
      // -------------------------------------------

      if (!studentWise && installments.length) {

        const visibleInstallments = [...installments]

          .sort((a, b) =>
            Number(a.number) - Number(b.number)
          )

          .filter(item => matches(fee, item));

        visibleInstallments.forEach((item, index) => {

          addFeeRow(
            fee,
            item,
            index === 0
          );
        });

        return;
      }

      // -------------------------------------------
      // STUDENT-WISE VIEW
      // Show main fee and the full installment schedule.
      // -------------------------------------------

      if (
        !matches(fee) &&
        !(
          studentWise &&
          installments.some(item => matches(fee, item))
        )
      ) {
        return;
      }

      addFeeRow(fee);

      if (studentWise && installments.length) {

        const detailsRow = document.createElement("tr");

        detailsRow.className = "fee-installment-row";

        const cell = document.createElement("td");

        cell.colSpan = 9;

        cell.appendChild(
          createInstallmentDetails(fee)
        );

        detailsRow.appendChild(cell);

        feeBody.appendChild(detailsRow);
      }
    });

    if (!feeBody.children.length) {

      emptyRow(
        feeBody,
        9,
        "No matching fee records."
      );
    }
  }

  // -----------------------------------------------
  // PENDING REVIEW REQUESTS
  // -----------------------------------------------

  function installmentLabel(payment) {
    return payment.installmentNumber
      ? "#" + payment.installmentNumber
      : "—";
  }

  function reviewActions(payment) {
    return ["approved", "rejected"].map(status => ({
      action: "review-payment",

      label: status === "approved"
        ? "Approve"
        : "Reject",

      id: payment.id,
      status
    }));
  }

  function renderPendingPayments() {
    pendingPaymentBody.replaceChildren();

    const pending = payments.filter(
      payment => isPendingReview(payment.status)
    ).sort((a, b) =>
      dateValue(b.createdAt) -
      dateValue(a.createdAt)
    );

    if (!pending.length) {
      emptyRow(
        pendingPaymentBody,
        7,
        "No payments are awaiting review."
      );
    }

    pending.forEach(payment => {

      const row = addRow(pendingPaymentBody, [
        payment.studentName || "—",
        payment.feeType || "—",
        installmentLabel(payment),
        money(payment.amount),
        payment.transactionReference || "—",
        formatDate(payment.createdAt)
      ]);

      row.appendChild(
        actionCell(reviewActions(payment))
      );
    });
  }

  // -----------------------------------------------
  // PAYMENT TRANSACTION HISTORY
  // -----------------------------------------------

  function renderPayments() {
    paymentBody.replaceChildren();

    const term = $("payment-search").value
      .trim()
      .toLowerCase();

    const filter = $("payment-status-filter").value;

    const visible = payments.filter(payment =>

      selectedStudent(payment) &&

      [
        payment.studentName,
        payment.feeType,
        payment.transactionReference,
        paymentStatusLabel(payment.status),
        payment.method,
        payment.paymentDate

      ].join(" ").toLowerCase().includes(term) &&

      (
        filter === "all" ||

        (
          filter === "pending"

            ? isPendingReview(payment.status)

            : filter === payment.status
        )
      )

    ).sort((a, b) =>
      dateValue(b.createdAt) -
      dateValue(a.createdAt)
    );

    if (!visible.length) {
      emptyRow(
        paymentBody,
        11,
        "No matching transactions."
      );
    }

    visible.forEach(payment => {
      const linkedFee = fees.find(
        fee => fee.id === payment.feeId
      );

      const row = addRow(paymentBody, [

        formatDate(payment.createdAt),

        payment.studentName || "—",

        linkedFee?.feeType || payment.feeType || "—",

        installmentLabel(payment),

        money(payment.amount),

        payment.method || "—",

        payment.paymentDate || "—",

        payment.transactionReference || "—",

        paymentStatusLabel(payment.status),

        formatDate(payment.reviewedAt)
      ]);

      row.appendChild(
        actionCell([

          ...(
            isPendingReview(payment.status)

              ? reviewActions(payment)

              : []
          ),

          {
            action: "edit-payment",
            label: "Edit",
            id: payment.id
          },

          {
            action: "delete-payment",
            label: "Delete",
            id: payment.id
          }
        ])
      );
    });
  }

  // -----------------------------------------------
  // RECORD OWNERSHIP AND CHANGE VALIDATION
  // -----------------------------------------------

  function assertOwned(record) {
    if (!record || record.academyId !== academyId) {
      throw new Error(
        "Record is unavailable in this academy."
      );
    }
  }

  function fingerprint(record, kind) {

    const fields = kind === "fee"

      ? [
          "academyId",
          "studentId",
          "feeType",
          "description",
          "amount",
          "amountPaid",
          "dueDate",
          "paymentPlan",
          "installments",
          "status",
          "updatedAt",
          "feeDeleteToken"
        ]

      : [
          "academyId",
          "studentId",
          "feeId",
          "installmentNumber",
          "amount",
          "status",
          "transactionReference",
          "method",
          "paymentDate",
          "reviewedAt"
        ];

    return JSON.stringify(
  fields.map(key => record[key] ?? null),
  (_key, value) => {
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value)
    ) {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map(key => [key, value[key]])
      );
    }

    return value;
  }
);
  }

  function ensureUnchanged(current, expected, kind) {
    if (
      fingerprint(current, kind) !==
      fingerprint(expected, kind)
    ) {
      throw new Error(
        "This record has changed. Close the editor and refresh the page before retrying."
      );
    }
  }

  // -----------------------------------------------
  // ADJUST PAYMENT AND INSTALLMENT BALANCES
  // -----------------------------------------------

  function paymentDeltaUpdate(fee, payment, nextPayment) {

    const before = payment.status === "approved"
      ? validAmount(payment.amount)
      : 0;

    const after = nextPayment?.status === "approved"
      ? validAmount(nextPayment.amount)
      : 0;

    const delta = after - before;

    if (!delta) return null;

    if (fee.feeDeleteToken) {
      throw new Error(
        "This fee is marked for deletion. Cancel its deletion before adjusting payments."
      );
    }

    const total = validAmount(fee.amount);

    const paid =
      cents(fee.amountPaid || 0) + delta;

    if (paid < 0 || paid > total) {
      throw new Error(
        "This correction would make the fee balance invalid."
      );
    }

    const update = {
      amountPaid: rupees(paid),
      status: feeStatus(paid, total),
      updatedAt: serverTimestamp()
    };

    if (fee.paymentPlan === "installments") {

      const installments = (fee.installments || [])
        .map(item => ({ ...item }));

      const index = installments.findIndex(item =>
        Number(item.number) ===
        Number(payment.installmentNumber)
      );

      if (index < 0) {
        throw new Error(
          "The linked installment could not be found."
        );
      }

      const entry = installments[index];

      const entryTotal = validAmount(entry.amount);

      const entryPaid =
        cents(entry.amountPaid || 0) + delta;

      if (entryPaid < 0 || entryPaid > entryTotal) {
        throw new Error(
          "This correction exceeds the installment's valid balance."
        );
      }

      entry.amountPaid = rupees(entryPaid);

      entry.status = feeStatus(
        entryPaid,
        entryTotal
      );

      update.installments = installments;

    } else if (payment.installmentNumber) {
      throw new Error(
        "The payment no longer matches its fee plan."
      );
    }

    return update;
  }

  // -----------------------------------------------
  // ATOMIC FIRESTORE PAYMENT UPDATE
  // -----------------------------------------------

  async function mutatePayment(
    expected,
    changes,
    remove = false
  ) {

    const ref = doc(
      db,
      "paymentSubmissions",
      expected.id
    );

    await runTransaction(db, async transaction => {

      const snapshot = await transaction.get(ref);

      if (!snapshot.exists()) {
        throw new Error(
          "This transaction no longer exists."
        );
      }

      const payment = snapshot.data();

      assertOwned(payment);

      ensureUnchanged(
        payment,
        expected,
        "payment"
      );

      const next = remove
        ? null
        : { ...payment, ...changes };

      if (next) {
        validAmount(next.amount);
      }

      const needsFee =
        payment.status === "approved" ||
        next?.status === "approved";

      if (needsFee) {

        const feeRef = doc(
          db,
          "fees",
          payment.feeId
        );

        const feeSnap = await transaction.get(feeRef);

        if (!feeSnap.exists()) {
          throw new Error(
            "The linked fee was not found. Cannot change an approved balance."
          );
        }

        const fee = feeSnap.data();

        assertOwned(fee);

        if (fee.studentId !== payment.studentId) {
          throw new Error(
            "The payment and fee belong to different students."
          );
        }

        const update = paymentDeltaUpdate(
          fee,
          payment,
          next
        );

        if (update) {
          transaction.update(feeRef, update);
        }
      }

      if (remove) {
        transaction.delete(ref);

      } else {
        transaction.update(ref, {
          ...changes,
          reviewedBy: adminUid,
          reviewedAt: serverTimestamp()
        });
      }
    });
  }

  // -----------------------------------------------
  // ACTION PROCESSOR
  // -----------------------------------------------

  async function runAction(
    task,
    success,
    inEditor = false
  ) {

    if (busy || !academyId || !adminUid) return;

    setBusy(true);

    if (inEditor) {
      $("fee-edit-message").hidden = true;
    }

    try {
      await task();

    } catch (error) {

      console.error(
        "Fee management action failed:",
        error
      );

      const detail =
  error.code === "permission-denied"
    ? "You do not have permission to perform this action."

    : error.code === "unavailable" ||
      error.code === "deadline-exceeded" ||
      /connection failed|network|offline/i.test(error.message || "")
    ? "Unable to connect to the database. Check your internet connection and refresh the records before retrying."

    : error.message || "Could not complete this action.";

      if (inEditor) {

        $("fee-edit-message").textContent = detail;
        $("fee-edit-message").hidden = false;
        $("fee-edit-message").className = "form-message error";

      } else {
        showMessage(detail, "error");
      }

      setBusy(false);
      return;
    }

    if (inEditor) {
      $("fee-edit-dialog").close();
    }

    try {
      await reloadRecords();

      showMessage(success, "success");

    } catch (error) {

      console.error("Refresh failed:", error);

      showMessage(
        success + " Refresh the page to see updated records.",
        "info"
      );

    } finally {
      setBusy(false);
    }
  }

  // -----------------------------------------------
  // APPROVE OR REJECT PAYMENT
  // -----------------------------------------------

  async function reviewPayment(id, status) {

    const payment = payments.find(
      item => item.id === id
    );

    if (
      busy ||
      !payment ||
      !isPendingReview(payment.status) ||
      !["approved", "rejected"].includes(status)
    ) return;

    if (
      status === "approved" &&
      !confirm(
        "Confirm you verified this payment in your bank/UPI account?"
      )
    ) return;

    await runAction(
      () => mutatePayment(payment, { status }),
      "Payment " + status + "."
    );
  }

  // -----------------------------------------------
  // EDIT FEE AND PAYMENT DIALOG
  // -----------------------------------------------

  let editing = null;

  const editor = $("fee-edit-dialog");
  const editorForm = $("fee-edit-form");
  const editorFields = $("fee-edit-fields");

  function editorField(
    parent,
    id,
    label,
    value,
    options = {}
  ) {

    const group = document.createElement("div");
    group.className = "form-group";

    const caption = document.createElement("label");

    caption.htmlFor = id;
    caption.textContent = label;

    const input = document.createElement(
      options.choices ? "select" : "input"
    );

    input.id = id;

    if (options.choices) {

      options.choices.forEach(([key, title]) => {
        const option = document.createElement("option");

        option.value = key;
        option.textContent = title;

        input.appendChild(option);
      });

    } else {
      input.type = options.type || "text";
    }

    input.value = value ?? "";

    input.required = options.required !== false;

    if (options.maxLength) {
      input.maxLength = options.maxLength;
    }

    if (options.type === "number") {
      input.min = options.min || "0.01";
      input.step = "0.01";
    }

    if (options.readOnly) {
      input.readOnly = true;
    }

    group.append(caption, input);

    parent.appendChild(group);

    return input;
  }

  function openEditor(kind, id) {
    if (busy) return;

    const record = (kind === "fee" ? fees : payments)
      .find(item => item.id === id);

    if (!record) return;

    editing = { kind, record };

    editorFields.replaceChildren();

    $("fee-edit-installments").replaceChildren();

    $("fee-edit-message").hidden = true;

    $("fee-edit-title").textContent =
      kind === "fee"
        ? "Edit Assigned Fee"
        : "Edit Payment Transaction";

    $("fee-edit-context").textContent =
      (record.studentName || "Student") +
      " · " +
      (record.feeType || "Fee");

    if (kind === "fee") {

      editorField(
        editorFields,
        "edit-fee-type",
        "Fee type",
        record.feeType,
        { maxLength: 80 }
      );

      editorField(
        editorFields,
        "edit-description",
        "Description",
        record.description,
        {
          maxLength: 250,
          required: false
        }
      );

      const installments =
        record.paymentPlan === "installments";

      editorField(
        editorFields,
        "edit-amount",
        "Total assigned (₹)",
        record.amount,
        {
          type: "number",
          readOnly: installments
        }
      );

      editorField(
        editorFields,
        "edit-due-date",
        "Final due date",
        effectiveDueDate(record),
        {
          type: "date",
          readOnly: installments
        }
      );

      if (installments) {

        const container = $("fee-edit-installments");

        const heading = document.createElement("h3");

        heading.textContent = "Installments";

        container.appendChild(heading);

        (record.installments || []).forEach((item, index) => {

          const row = document.createElement("div");

          row.className = "fee-editor-installment";

          const info = document.createElement("p");

          info.textContent =
            "Installment #" + item.number +
            " · Already paid: " + money(item.amountPaid);

          row.appendChild(info);

          editorField(
            row,
            "edit-inst-amount-" + index,
            "Scheduled amount (₹)",
            item.amount,
            { type: "number" }
          );

          editorField(
            row,
            "edit-inst-date-" + index,
            "Due date",
            item.dueDate,
            { type: "date" }
          );

          row.addEventListener("input", () => {

            const items = record.installments.map((_, i) => ({
              amount: cents(
                $("edit-inst-amount-" + i).value
              ),

              date: $("edit-inst-date-" + i).value
            }));

            $("edit-amount").value = rupees(
              items.reduce(
                (sum, item) => sum + item.amount,
                0
              )
            ).toFixed(2);

            $("edit-due-date").value = items
              .map(item => item.date)
              .sort()
              .at(-1) || "";
          });

          container.appendChild(row);
        });
      }

    } else {

      editorField(
        editorFields,
        "edit-amount",
        "Payment amount (₹)",
        record.amount,
        { type: "number" }
      );

      editorField(
        editorFields,
        "edit-reference",
        "Transaction reference",
        record.transactionReference,
        { maxLength: 250 }
      );

      editorField(
        editorFields,
        "edit-method",
        "Payment method",
        record.method || "upi",
        {
         choices: [
                  ["upi", "UPI"],
                  ["bank-transfer", "Bank transfer"],
                  ["other", "Other"],

                  ...(
                    record.method &&
                    !["upi", "bank-transfer", "other"].includes(record.method)
                      ? [[record.method, record.method]]
                      : []
                  )
                ]
        }
      );

      editorField(
        editorFields,
        "edit-payment-date",
        "Payment date",
        record.paymentDate || "",
        { type: "date" }
      );

      editorField(
        editorFields,
        "edit-status",
        "Review status",

        isPendingReview(record.status)
          ? "pending_review"
          : record.status,

        {
          choices: [
            ["pending_review", "Pending review"],
            ["approved", "Approved"],
            ["rejected", "Rejected"],

            ...(
              record.status === "refunded"

                ? [["refunded", "Refunded"]]

                : []
            )
          ]
        }
      );

      const note = document.createElement("p");

      note.className = "form-help";

      note.textContent =
        "Changing an approved amount or status corrects the recorded balance. It does not send or refund money.";

      $("fee-edit-installments").appendChild(note);
    }

    editor.showModal();
  }

  // -----------------------------------------------
  // VALIDATE EDITED FEE
  // -----------------------------------------------

  function editFeeChanges(record) {

    const feeType = $("edit-fee-type").value.trim();

    if (!feeType) {
      throw new Error("Enter a fee type.");
    }

    const changes = {
      feeType,
      description: $("edit-description").value.trim()
    };

    const paid = cents(record.amountPaid || 0);

    let total;

    if (record.paymentPlan === "installments") {

      if (!record.installments?.length) {
        throw new Error(
          "This fee has no valid installment schedule."
        );
      }

      let lastDate = "";

      changes.installments = record.installments.map(
        (item, index) => {

          const amount = validAmount(
            $("edit-inst-amount-" + index).value
          );

          const alreadyPaid = cents(item.amountPaid || 0);

          const dueDate = validDate(
            $("edit-inst-date-" + index).value
          );

          if (amount < alreadyPaid) {
            throw new Error(
              "An installment cannot be less than the amount already paid."
            );
          }

          if (lastDate && dueDate < lastDate) {
            throw new Error(
              "Installment dates must be in chronological order."
            );
          }

          lastDate = dueDate;

          return {
            ...item,
            amount: rupees(amount),
            dueDate,
            status: feeStatus(alreadyPaid, amount)
          };
        }
      );

      const installmentPaid = changes.installments.reduce(
        (sum, item) => sum + cents(item.amountPaid || 0),
        0
      );

      if (installmentPaid !== paid) {
        throw new Error(
          "Existing installment payments do not match the fee's recorded paid total. Reconcile them before editing."
        );
      }

      total = changes.installments.reduce(
        (sum, item) => sum + cents(item.amount),
        0
      );

      changes.dueDate = lastDate;

    } else {

      total = validAmount(
        $("edit-amount").value
      );

      changes.dueDate = validDate(
        $("edit-due-date").value
      );
    }

    if (total < paid || !Number.isSafeInteger(total)) {
      throw new Error(
        "The assigned fee cannot be lower than the amount already approved."
      );
    }

    return {
      ...changes,
      amount: rupees(total),
      status: feeStatus(paid, total),
      updatedAt: serverTimestamp()
    };
  }

  // -----------------------------------------------
  // SAVE EDITED FEE OR TRANSACTION
  // -----------------------------------------------

  async function saveEdit(event) {

    event.preventDefault();

    if (
      !editing ||
      busy ||
      !editorForm.reportValidity()
    ) return;

    const { kind, record } = editing;

    if (kind === "fee") {

      await runAction(async () => {

        const changes = editFeeChanges(record);

        await runTransaction(db, async transaction => {

          const ref = doc(db, "fees", record.id);

          const snapshot = await transaction.get(ref);

          if (!snapshot.exists()) {
            throw new Error(
              "The fee no longer exists."
            );
          }

          assertOwned(snapshot.data());

          ensureUnchanged(
            snapshot.data(),
            record,
            "fee"
          );

          if (snapshot.data().feeDeleteToken) {
            throw new Error(
              "Cancel the fee deletion before editing it."
            );
          }

          transaction.update(ref, changes);
        });

      }, "Assigned fee updated.", true);

    } else {

      if (
        $("edit-status").value === "approved" ||
        record.status === "approved"
      ) {
        if (!confirm(
          "Confirm this correction against your bank/UPI records. It changes the recorded balance, not the actual payment."
        )) return;
      }

      await runAction(async () => {

        const reference = $("edit-reference").value.trim();

        if (!reference) {
          throw new Error(
            "Enter the transaction reference."
          );
        }

        const changes = {
          amount: rupees(
            validAmount($("edit-amount").value)
          ),

          transactionReference: reference,

          method: $("edit-method").value,

          paymentDate: validDate(
            $("edit-payment-date").value
          ),

          status: $("edit-status").value
        };

        if (
          ![
            "pending_review",
            "approved",
            "rejected",
            "refunded"

          ].includes(changes.status)
        ) {
          throw new Error(
            "Choose a valid status."
          );
        }

        await mutatePayment(record, changes);

      }, "Payment transaction updated.", true);
    }
  }

  // -----------------------------------------------
  // FEE DELETION PROTECTION
  // -----------------------------------------------

  async function releaseDeleteToken(ref, token) {

    await runTransaction(db, async transaction => {

      const snapshot = await transaction.get(ref);

      if (!snapshot.exists()) return;

      const current = snapshot.data();

      assertOwned(current);

      if (current.feeDeleteToken === token) {

        transaction.update(ref, {
          feeDeleteToken: "",
          updatedAt: serverTimestamp()
        });
      }
    });
  }

  async function cancelDelete(id) {

    const fee = fees.find(
      item => item.id === id
    );

    if (!fee?.feeDeleteToken || busy) return;

    await runAction(

      () => releaseDeleteToken(
        doc(db, "fees", id),
        fee.feeDeleteToken
      ),

      "Fee deletion cancelled."
    );
  }

  // -----------------------------------------------
  // DELETE ASSIGNED FEE
  // -----------------------------------------------

  async function deleteFee(id) {

    const fee = fees.find(
      item => item.id === id
    );

    if (busy || !fee) return;

    if (!confirm(
      "Delete this assigned fee and its entire installment schedule, if applicable? Fees with payment history must be reconciled first."
    )) return;

    await runAction(async () => {

      const ref = doc(db, "fees", id);

      const token = doc(collection(db, "fees")).id;

      // Prevent new student payments during deletion.

      await runTransaction(db, async transaction => {

        const snapshot = await transaction.get(ref);

        if (!snapshot.exists()) {
          throw new Error(
            "The fee no longer exists."
          );
        }

        const current = snapshot.data();

        assertOwned(current);

        ensureUnchanged(
          current,
          fee,
          "fee"
        );

        if (cents(current.amountPaid || 0) !== 0) {
          throw new Error(
            "Cannot delete a fee with an approved balance."
          );
        }

        transaction.update(ref, {
          feeDeleteToken: token,
          updatedAt: serverTimestamp()
        });
      });

      try {

        const linked = await getDocsFromServer(
          query(
            collection(db, "paymentSubmissions"),

            where("academyId", "==", academyId),

            where("feeId", "==", id)
          )
        );

        if (!linked.empty) {
          throw new Error(
            "This fee has linked transactions. Review or remove those transactions first if they were entered in error."
          );
        }

        await runTransaction(db, async transaction => {

          const snapshot = await transaction.get(ref);

          if (!snapshot.exists()) {
            throw new Error(
              "The fee no longer exists."
            );
          }

          const current = snapshot.data();

          assertOwned(current);

          if (
            current.feeDeleteToken !== token ||
            cents(current.amountPaid || 0) !== 0
          ) {
            throw new Error(
              "The fee changed during deletion. Refresh and try again."
            );
          }

          transaction.delete(ref);
        });

      } catch (error) {

        try {
          await releaseDeleteToken(ref, token);

        } catch (releaseError) {

          console.error(
            "Deletion lock release failed:",
            releaseError
          );

          throw new Error(
            "Deletion could not finish. Refresh records, then choose Retry Delete or Cancel Deletion."
          );
        }

        try {
          await reloadRecords();

        } catch (refreshError) {
          console.error(refreshError);
        }

        throw error;
      }

    }, "Assigned fee deleted.");
  }

  // -----------------------------------------------
  // DELETE PAYMENT TRANSACTION
  // -----------------------------------------------

  async function deletePayment(id) {

    const payment = payments.find(
      item => item.id === id
    );

    if (busy || !payment) return;

    const warning = payment.status === "approved"

      ? "Delete this approved transaction? Its amount will be removed from the recorded fee and installment balance. This does not refund money."

      : "Permanently delete this payment transaction?";

    if (!confirm(warning)) return;

    await runAction(
      () => mutatePayment(payment, {}, true),
      "Payment transaction deleted."
    );
  }

  // -----------------------------------------------
  // BUTTON ACTION EVENTS
  // -----------------------------------------------

  document.addEventListener("click", event => {

    const button = event.target.closest(
      "[data-fees-action]"
    );

    if (!button || busy) return;

    const id = button.dataset.recordId;

    switch (button.dataset.feesAction) {

      case "refresh-records":

        runAction(
          reloadRecords,
          "Fee records refreshed."
        );

        break;

      case "review-payment":

        reviewPayment(
          id,
          button.dataset.nextStatus
        );

        break;

      case "edit-fee":

        openEditor("fee", id);

        break;

      case "edit-payment":

        openEditor("payment", id);

        break;

      case "delete-fee":

        deleteFee(id);

        break;

      case "cancel-delete":

        cancelDelete(id);

        break;

      case "delete-payment":

        deletePayment(id);

        break;
    }
  });

  editorForm.addEventListener(
    "submit",
    saveEdit
  );

  $("fee-edit-cancel").addEventListener(
    "click",
    () => {
      if (!busy) editor.close();
    }
  );

  editor.addEventListener("cancel", event => {
    if (busy) event.preventDefault();
  });

  editor.addEventListener("close", () => {
    editing = null;
  });

  // -----------------------------------------------
  // FORM AND FILTER EVENTS
  // -----------------------------------------------

  assignmentForm.addEventListener(
    "submit",
    assignFees
  );

  assignmentMode.addEventListener(
    "change",
    updateModeVisibility
  );

  useCommonCheckbox.addEventListener(
    "change",
    renderGroupAmounts
  );

  commonAmountInput.addEventListener(
    "input",
    renderSchedulePreview
  );

  paymentPlan.addEventListener(
    "change",
    updatePlanVisibility
  );

  [
    "fee-individual-amount",
    "fee-installment-count",
    "fee-installment-frequency",
    "fee-first-installment-date",
    "fee-due-date"

  ].forEach(id => {

    $(id).addEventListener(
      "input",
      renderSchedulePreview
    );

    $(id).addEventListener(
      "change",
      renderSchedulePreview
    );
  });

  // Switching student changes the fee table display mode.

  $("fee-record-student-filter").addEventListener(
    "change",
    () => {
      renderFees();
      renderPayments();
    }
  );

  $("fee-record-search").addEventListener(
    "input",
    renderFees
  );

  $("fee-record-status").addEventListener(
    "change",
    renderFees
  );

  $("payment-search").addEventListener(
    "input",
    renderPayments
  );

  $("payment-status-filter").addEventListener(
    "change",
    renderPayments
  );

  $("todays-due-search").addEventListener(
    "input",
    renderTodaysDuePayments
  );

  $("due-miss-search").addEventListener(
    "input",
    renderDueMissPayments
  );

  // -----------------------------------------------
  // AUTHENTICATION AND INITIALIZATION
  // -----------------------------------------------

  onAuthStateChanged(auth, async user => {

    if (!user) {

      showMessage(
        "Sign in as an active academy administrator.",
        "error"
      );

      return;
    }

    try {

      const profileSnapshot = await getDoc(
        doc(db, "users", user.uid)
      );

      if (!profileSnapshot.exists()) {
        throw new Error(
          "User profile not found."
        );
      }

      const profile = profileSnapshot.data();

      if (
        profile.role !== "admin" ||
        profile.isActive !== true ||
        !profile.academyId
      ) {
        throw new Error(
          "An active academy administrator account is required."
        );
      }

      adminUid = user.uid;

      academyId = profile.academyId;

      await Promise.all([
        loadStudents(),
        reloadRecords()
      ]);

      refreshStudentFilter();

      renderAll();

      updateModeVisibility();
      updatePlanVisibility();
      renderGroupAmounts();

      activateTab("panel-assign");

      showMessage(
        "Fee records and payment submissions loaded."
      );

    } catch (error) {

      console.error(
        "Fees page initialization failed:",
        error
      );

      showMessage(

        error.code === "permission-denied"

          ? "Firestore denied access. Check users, fees and paymentSubmissions rules."

          : error.message || "Could not load the Fees page.",

        "error"
      );
    }
  });

})();