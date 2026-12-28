window.FILE_TYPES = JSON.parse(document.getElementById('macroForm').dataset.fileTypes);

window.addEventListener('DOMContentLoaded', () => {
  const levelIdInput = document.getElementById("id");
  const nameInput = document.getElementById("name");
  const authorInput = document.getElementById("author");

  const nextButton = document.getElementById("nextButton");
  const step1 = document.getElementById("step1");
  const step2 = document.getElementById("step2");

  const fileInput = document.getElementById("macroFile");
  const fileTypeText = document.getElementById("fileType");
  const submitButton = document.getElementById("submitButton");
  const uploadButton = document.getElementById("uploadButton");

  const expectedFileTypes = Object.values(window.FILE_TYPES).flat();
  if (fileInput) {
    fileInput.setAttribute('accept', expectedFileTypes.map(t => '.' + t).join(', '));
}

  function checkFile() {
    if (fileInput.files.length > 0) {
      const fileName = fileInput.files[0].name;
      let fileType = fileName.split('.').pop();
      
      uploadButton.textContent = fileName;

      if (fileName.endsWith('.gdr.json') || /\.gdr(\s*\(\d+\))?\.json$/.test(fileName)) {
        fileType = 'gdr.json';
      }

      if (expectedFileTypes.length > 0 && !expectedFileTypes.includes(fileType)) {
        fileTypeText.style.whiteSpace = "pre-line";
		fileTypeText.textContent = `Invalid file type: .${fileType}\nPing me (Silver) on discord to request a new format`;
        fileTypeText.style.color = "red";
        submitButton.disabled = true;
      } else {
        fileTypeText.textContent = "";
        submitButton.disabled = false;
      }

    } else {
      uploadButton.textContent = "No file chosen";
      fileTypeText.textContent = "";
      submitButton.disabled = true;
    }
  }

  if (fileInput) fileInput.addEventListener("change", checkFile);

  if (uploadButton) {
    uploadButton.addEventListener('click', () => {
      fileInput.click();
    });
  }

  let searchDebounce;

  function searchLevel() {
    const levelId = levelIdInput.value.trim();

    clearTimeout(searchDebounce);

    if (!/^\d+$/.test(levelId)) {
      // not a valid level id yet: clear any stale result so Next isn't left enabled
      nameInput.value = "";
      authorInput.value = "";
      nextButton.disabled = true;
      return;
    }

    // debounce keystrokes so we don't query the API on every character
    searchDebounce = setTimeout(() => {
      fetch(`/api/level/${levelId}`)
        .then(res => res.json())
        .then(data => {
          // drop the response if the user has since changed the id
          if (levelIdInput.value.trim() !== levelId) return;

          nameInput.value = data.name || "Not found";
          authorInput.value = data.author || "Unknown";
          nextButton.disabled = !(data.name && data.author);
        })
        .catch(error => {
          if (levelIdInput.value.trim() !== levelId) return;
          console.log(error);
          nextButton.disabled = true;
        });
    }, 400);
  }

  levelIdInput.addEventListener("input", searchLevel);

  nextButton.addEventListener("click", () => {
    step1.style.display = "none";
    step2.style.display = "block";
  });

  const toggleButtons = document.querySelectorAll('.noclip-button');
  const hiddenNoclipInput = document.getElementById('noclip');

  toggleButtons.forEach(button => {
    button.addEventListener('click', function () {
      toggleButtons.forEach(button => {
        button.classList.remove('selected');
      });

      this.classList.add('selected');

      const selectedValue = this.getAttribute('data-value');
      hiddenNoclipInput.value = selectedValue;
    });
  });

  const macroForm = document.getElementById("macroForm");

  macroForm.addEventListener("submit", () => {
    submitButton.disabled = true;
  });
});