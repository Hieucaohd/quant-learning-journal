function updateImportForm(event) {
  const input = document.querySelector("#plan-file");
  if (!input) return;

  document.querySelector("#plan-file-name").textContent = input.files?.[0]?.name || "Chưa chọn tệp";
  const mode = document.querySelector("#import-type").value;
  const sourcePlan = document.querySelector("#target-plan-field");
  const habitPlan = document.querySelector("#habit-plan-field");
  sourcePlan.hidden = mode !== "overwrite_course";
  sourcePlan.querySelector("select").required = !sourcePlan.hidden;
  habitPlan.hidden = mode !== "habit";

  const habitKit = document.querySelector("#habit-kit-download");
  const habitPlanId = habitPlan.querySelector("select").value;
  const url = new URL(habitKit.href);
  if (habitPlanId) url.searchParams.set("plan_id", habitPlanId);
  else url.searchParams.delete("plan_id");
  if (habitKit.href !== url.href) habitKit.href = url.href;

  if (!event || event.detail?.preview) {
    document.querySelector("#import-preview")?.scrollIntoView({ block: "start" });
  }
}

document.addEventListener("click", async (event) => {
  if (!event.target.closest("#copy-ai-prompt")) return;
  const prompt = document.querySelector("#ai-prompt");
  const status = document.querySelector("#copy-ai-prompt-status");
  try {
    await navigator.clipboard.writeText(prompt.value);
  } catch {
    prompt.select();
    if (!document.execCommand("copy")) {
      status.textContent = "Không sao chép được, hãy chọn và sao chép thủ công.";
      return;
    }
  }
  status.textContent = "Đã sao chép prompt.";
});

updateImportForm();
document.addEventListener("journal:render", updateImportForm);
document.addEventListener("change", (event) => {
  if (event.target.matches("#plan-file, #import-type, #habit-plan-field select")) updateImportForm(event);
});
