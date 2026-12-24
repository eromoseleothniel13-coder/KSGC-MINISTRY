
// ===================================
// K.S.G.C MANAGEMENT SYSTEM
// MAIN JAVASCRIPT
// ===================================


// ===================================
// NETWORK CONNECTION STATUS
// ===================================

const networkStatus = document.createElement("div");
networkStatus.className = "network-status";
networkStatus.setAttribute("role", "status");
networkStatus.setAttribute("aria-live", "polite");
networkStatus.hidden = true;

const networkStatusSpinner = document.createElement("span");
networkStatusSpinner.className = "network-status-spinner";
networkStatusSpinner.setAttribute("aria-hidden", "true");

const networkStatusMessage = document.createElement("span");
networkStatusMessage.textContent = "You're offline. Waiting for connection...";

networkStatus.append(networkStatusSpinner, networkStatusMessage);
document.body.prepend(networkStatus);

function updateNetworkStatus() {
    networkStatus.hidden = navigator.onLine;
}

window.addEventListener("offline", updateNetworkStatus);
window.addEventListener("online", updateNetworkStatus);
updateNetworkStatus();

let deferredInstallPrompt = null;
const installAppButton = document.createElement("button");
installAppButton.className = "pwa-install-button";
installAppButton.type = "button";
installAppButton.textContent = "Install App";
installAppButton.setAttribute("aria-label", "Install K.S.G.C Ministry app");
installAppButton.hidden = true;
document.body.append(installAppButton);

window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installAppButton.hidden = false;
});

installAppButton.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;

    try {
        await deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
    } catch (error) {
        console.error("PWA installation prompt failed:", error);
    } finally {
        deferredInstallPrompt = null;
        installAppButton.hidden = true;
    }
});

window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installAppButton.hidden = true;
});

if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js")
        .catch(error => {
            console.error("Service worker registration failed:", error);
        });
}


// ===================================
// 1. PASSWORD VISIBILITY
// ===================================

function togglePassword(inputId, button) {
    const passwordInput = document.getElementById(inputId);

    if (!passwordInput) return;

    const isHidden = passwordInput.type === "password";
    passwordInput.type = isHidden ? "text" : "password";

    if (isHidden) {
        button.innerHTML = '<i data-lucide="eye-off"></i>';
    } else {
        button.innerHTML = '<i data-lucide="eye"></i>';
    }

    const label = button.getAttribute("aria-label") || "Show password";
    button.setAttribute(
        "aria-label",
        label.replace(/^(Show|Hide)/, isHidden ? "Hide" : "Show")
    );

    if (window.lucide) {
        lucide.createIcons();
    }
}

function toggleRecordingCode(codeElement, code, button) {
    const isHidden = codeElement.textContent === "••••••••";
    codeElement.textContent = isHidden ? code : "••••••••";
    button.innerHTML = isHidden
        ? '<i data-lucide="eye-off"></i>'
        : '<i data-lucide="eye"></i>';
    button.setAttribute(
        "aria-label",
        isHidden ? "Hide recording code" : "Show recording code"
    );

    if (window.lucide) {
        lucide.createIcons();
    }
}



// ===================================
// 2. MEMBER REGISTRATION
// ===================================

const registrationForm = document.getElementById("registrationForm");

if (registrationForm) {

    const registerButton = document.getElementById("submitRegistration");
    const registrationMessage = document.getElementById("message");

    registerButton.addEventListener("click", async function () {

        const fullName = document.getElementById("fullName").value.trim();
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;
        const confirmPassword = document.getElementById("confirmPassword").value;

        registrationMessage.textContent = "";
        registrationMessage.style.color = "#d12b2b";

        if (!registrationForm.reportValidity()) return;

        if (password.length < 8) {
            registrationMessage.textContent =
                "Password must contain at least 8 characters.";
            return;
        }

        if (password !== confirmPassword) {
            registrationMessage.textContent =
                "Your passwords do not match.";
            return;
        }

        registerButton.disabled = true;
        registerButton.textContent = "Creating Account...";

        try {

            const response = await fetch("/api/register", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    fullName,
                    email,
                    password
                })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || "Registration failed.");
            }

            registrationMessage.style.color = "green";
            registrationMessage.textContent =
                "Registration successful! Redirecting...";

            setTimeout(function () {
                window.location.href = "members.html";
            }, 1200);

        } catch (error) {

            registrationMessage.textContent =
                error.message || "Unable to connect to the server.";

        } finally {

            registerButton.disabled = false;
            registerButton.textContent = "Register";

        }

    });

}


// ===================================
// 3. MEMBER SIGN-IN
// ===================================

const loginForm = document.getElementById("loginForm");

if (loginForm) {

    const signInButton = document.getElementById("signInButton");
    const loginMessage = document.getElementById("loginMessage");

    loginForm.addEventListener("submit", async function (event) {
        event.preventDefault();

        const email = document.getElementById("loginEmail").value.trim();
        const password = document.getElementById("loginPassword").value;

        loginMessage.textContent = "";
        loginMessage.style.color = "#d12b2b";

        if (!loginForm.reportValidity()) return;

        signInButton.disabled = true;
        signInButton.textContent = "Signing In...";

        try {

            const response = await fetch("/api/login", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    email,
                    password
                })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || "Invalid email or password.");
            }

            loginMessage.style.color = "green";
            loginMessage.textContent = "Login successful!";

            window.location.href = "/members.html";

        } catch (error) {

            loginMessage.textContent =
                error.message || "Unable to connect to the server.";

        } finally {

            signInButton.disabled = false;
            signInButton.textContent = "Sign In";

        }

    });

}
// 4. DISPLAY LOGGED-IN MEMBER'S NAME

const welcomeMessage = document.getElementById("welcomeMessage");

if (welcomeMessage) {
    fetch("/api/me")
        .then(response => {
            if (!response.ok) {
                window.location.href = "login.html";
                throw new Error("Please sign in.");
            }
            return response.json();
        })
        .then(data => {
            welcomeMessage.textContent =
                "Welcome, " + data.member.full_name + "!";
        })
        .catch(error => {
            console.log(error);
        });
}

// 5. MEMBER LOGOUT

const logoutButton = document.getElementById("logoutButton");

if (logoutButton) {
    logoutButton.addEventListener("click", async function () {
        try {
            const response = await fetch("/api/logout", {
                method: "POST"
            });

            if (response.ok) {
                window.location.href = "login.html";
            } else {
                alert("Unable to log out. Please try again.");
            }
        } catch (error) {
            alert("Server connection failed.");
        }
    });
}

const memberPanelButtons = document.querySelectorAll(
    "[data-member-panel-target]"
);
const memberPanels = document.querySelectorAll("[data-member-panel]");

if (memberPanelButtons.length && memberPanels.length) {
    const memberPanelHeading = document.getElementById("memberPanelHeading");
    const youtubeLivestreamFrame =
        document.getElementById("youtubeLivestreamFrame");
    let youtubeLivestreamLoaded = false;
    let youtubeLivestreamPlayer = null;
    let youtubeIframeApiPromise = null;

    function loadYoutubeIframeApi() {
        if (window.YT && window.YT.Player) {
            return Promise.resolve(window.YT);
        }
        if (youtubeIframeApiPromise) return youtubeIframeApiPromise;

        youtubeIframeApiPromise = new Promise((resolve, reject) => {
            const previousReadyCallback =
                window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = () => {
                resolve(window.YT);
                if (typeof previousReadyCallback === "function") {
                    previousReadyCallback();
                }
            };

            const apiScript = document.createElement("script");
            apiScript.src = "https://www.youtube.com/iframe_api";
            apiScript.async = true;
            apiScript.onerror = () => {
                reject(new Error("Unable to load YouTube livestream controls."));
            };
            document.head.appendChild(apiScript);
        }).catch(error => {
            youtubeIframeApiPromise = null;
            throw error;
        });

        return youtubeIframeApiPromise;
    }

    function showYoutubeLivestreamStatus(message) {
        if (!youtubeLivestreamFrame || !youtubeLivestreamLoaded) return;
        if (youtubeLivestreamPlayer) {
            youtubeLivestreamPlayer.destroy();
            youtubeLivestreamPlayer = null;
        }
        const status = document.createElement("p");
        status.className = "youtube-livestream-status";
        status.textContent = message;
        youtubeLivestreamFrame.replaceChildren(status);
    }

    function loadYoutubeLivestream() {
        if (!youtubeLivestreamFrame || youtubeLivestreamLoaded) return;

        const channelId =
            youtubeLivestreamFrame.dataset.youtubeChannelId || "";
        if (!/^UC[\w-]{22}$/.test(channelId)) {
            youtubeLivestreamFrame.textContent =
                "The YouTube livestream is not configured correctly.";
            return;
        }

        const iframe = document.createElement("iframe");
        iframe.src =
            `https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(channelId)}&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`;
        iframe.title = "KSGC MINISTRY YouTube livestream";
        iframe.loading = "lazy";
        iframe.referrerPolicy = "strict-origin-when-cross-origin";
        iframe.allow =
            "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        iframe.allowFullscreen = true;
        youtubeLivestreamFrame.replaceChildren(iframe);
        youtubeLivestreamLoaded = true;

        loadYoutubeIframeApi()
            .then(youtubeApi => {
                if (!youtubeLivestreamLoaded || !iframe.isConnected) return;
                youtubeLivestreamPlayer = new youtubeApi.Player(iframe, {
                    events: {
                        onError: event => {
                            if ([100, 101, 150].includes(event.data)) {
                                showYoutubeLivestreamStatus(
                                    "Livestream not started."
                                );
                            }
                        }
                    }
                });
            })
            .catch(error => {
                console.error("YouTube livestream status check failed:", error);
                showYoutubeLivestreamStatus(
                    "Livestream status unavailable. Please open it on YouTube."
                );
            });
    }

    function stopYoutubeLivestream() {
        if (!youtubeLivestreamFrame || !youtubeLivestreamLoaded) return;
        youtubeLivestreamLoaded = false;
        if (youtubeLivestreamPlayer) {
            youtubeLivestreamPlayer.destroy();
            youtubeLivestreamPlayer = null;
        }
        youtubeLivestreamFrame.replaceChildren(
            document.createTextNode(
                "Select Live Stream to connect to the KSGC MINISTRY YouTube channel."
            )
        );
    }

    function showMemberPanel(panelName, updateHistory) {
        const selectedPanel = Array.from(memberPanels).find(
            panel => panel.dataset.memberPanel === panelName
        );
        if (!selectedPanel) return;

        if (panelName === "livestream") {
            loadYoutubeLivestream();
        } else {
            stopYoutubeLivestream();
        }

        memberPanels.forEach(panel => {
            panel.hidden = panel !== selectedPanel;
        });
        memberPanelButtons.forEach(button => {
            if (button.dataset.memberPanelTarget === panelName) {
                button.setAttribute("aria-current", "page");
            } else {
                button.removeAttribute("aria-current");
            }
        });

        const selectedButton = Array.from(memberPanelButtons).find(
            button => button.dataset.memberPanelTarget === panelName
        );
        if (memberPanelHeading && selectedButton) {
            memberPanelHeading.textContent = selectedButton.textContent.trim();
        }
        if (updateHistory) {
            window.location.hash = panelName;
        }
    }

    memberPanelButtons.forEach(button => {
        button.addEventListener("click", () => {
            showMemberPanel(button.dataset.memberPanelTarget, true);
        });
    });

    window.addEventListener("hashchange", () => {
        showMemberPanel(window.location.hash.slice(1), false);
    });

    const initialPanel = window.location.hash.slice(1) ||
        memberPanelButtons[0].dataset.memberPanelTarget;
    showMemberPanel(initialPanel, false);
}


// FORGOT PASSWORD FORM
const forgotPasswordForm =
    document.getElementById("forgotPasswordForm");

if (forgotPasswordForm) {
    forgotPasswordForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        const email = document.getElementById("resetEmail").value.trim();
        const button = document.getElementById("sendCodeButton");
        const message = document.getElementById("resetMessage");

        button.disabled = true;
        button.textContent = "Sending...";
        message.textContent = "";

        try {
            const response = await fetch("/api/forgot-password", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ email })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message);
            }

            message.style.color = "green";
            message.textContent = result.message;

        } catch (error) {
            message.style.color = "red";
            message.textContent =
                error.message || "Unable to connect to the server.";
        } finally {
            button.disabled = false;
            button.textContent = "Send Verification Code";
        }
    });
}


// RESET PASSWORD FORM
const resetPasswordButton =
    document.getElementById("resetPasswordButton");

if (resetPasswordButton) {
    resetPasswordButton.addEventListener("click", async function () {
        const email = document.getElementById("resetEmail").value.trim();
        const code = document.getElementById("verificationCode").value.trim();
        const newPassword = document.getElementById("newPassword").value;
        const message = document.getElementById("resetMessage");

        if (!/^\d{6}$/.test(code)) {
            message.style.color = "red";
            message.textContent =
                "Enter the 6-digit verification code sent to your email.";
            return;
        }

        resetPasswordButton.disabled = true;
        resetPasswordButton.textContent = "Resetting...";
        message.textContent = "";

        try {
            const response = await fetch("/api/reset-password", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    email,
                    code,
                    newPassword
                })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message);
            }

            message.style.color = "green";
            message.textContent = result.message;

            document.getElementById("verificationCode").value = "";
            document.getElementById("newPassword").value = "";

            resetPasswordButton.textContent = "Password Reset Successful";

            setTimeout(() => {
                window.location.href = "login.html";
            }, 2000);

        } catch (error) {
            message.style.color = "red";
            message.textContent =
                error.message || "Unable to reset password.";
        } finally {
            if (message.style.color !== "green") {
                resetPasswordButton.disabled = false;
                resetPasswordButton.textContent = "Reset Password";
            }
        }
    });
}

// MEDIA ADMIN LOGIN
const mediaAdminLoginForm =
    document.getElementById("mediaAdminLoginForm");

if (mediaAdminLoginForm) {
    mediaAdminLoginForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        const name = document.getElementById("mediaAdminName").value.trim();
        const password = document.getElementById("mediaAdminPassword").value;
        const message = document.getElementById("mediaAdminMessage");
        const button = document.getElementById("mediaAdminLoginButton");

        button.disabled = true;
        button.textContent = "Signing in...";
        message.textContent = "";

        try {
            const response = await fetch("/api/media-admin-login", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ name, password })
            });

            const contentType = response.headers.get("content-type") || "";
            if (!contentType.includes("application/json")) {
                throw new Error(
                    "The media admin login service is unavailable. Restart the server with node server.js and open this page through the K.S.G.C server."
                );
            }

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message);
            }

            window.location.href = result.redirect;

        } catch (error) {
            message.style.color = "red";
            message.textContent =
                error.message || "Unable to connect to the server.";
        } finally {
            button.disabled = false;
            button.textContent = "Sign In";
        }
    });
}

// MEDIA ADMIN LOGOUT
const mediaAdminLogout = document.getElementById("mediaAdminLogout");

if (mediaAdminLogout) {
    mediaAdminLogout.addEventListener("click", async function() {
        await fetch("/api/media-admin-logout", {
            method: "POST"
        });

        window.location.href = "media-admin-login-portal.html";
    });
}

// MEDIA ADMIN RECORDING PUBLISH
function startRecordingProgressPolling(
    progressId,
    progress,
    percentLabel,
    onError,
    onComplete
) {
    let active = true;
    let timer;
    let retryDelay = 1000;

    async function poll() {
        try {
            const response = await fetch(
                `/api/media/processing/${encodeURIComponent(progressId)}`
            );
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to load processing progress.");
            }

            if (!active) return;
            retryDelay = 1000;
            progress.value = result.progress;
            percentLabel.textContent = `${result.progress}%`;
            if (result.complete) {
                active = false;
                if (onComplete) onComplete(result);
                return;
            }
            timer = window.setTimeout(poll, 500);
        } catch (error) {
            if (!active) return;
            if (error instanceof TypeError) {
                percentLabel.textContent = "Reconnecting...";
                timer = window.setTimeout(poll, retryDelay);
                retryDelay = Math.min(retryDelay * 2, 10000);
                return;
            }
            active = false;
            percentLabel.textContent = "Progress unavailable";
            onError(error);
        }
    }

    poll();
    return () => {
        active = false;
        window.clearTimeout(timer);
    };
}

const recordingPublishForm =
    document.getElementById("recordingPublishForm");

if (recordingPublishForm) {
    const noiseChoiceInputs = document.querySelectorAll(
        'input[name="removeNoise"]'
    );
    const publishOriginalButton =
        document.getElementById("publishOriginalButton");
    const publishNoiseButton =
        document.getElementById("publishNoiseButton");
    const publishMessage =
        document.getElementById("recordingPublishMessage");
    const processingProgress =
        document.getElementById("recordingProcessingProgress");
    const processingPercent =
        document.getElementById("recordingProcessingPercent");

    function updatePublishAction() {
        const choice = recordingPublishForm.querySelector(
            'input[name="removeNoise"]:checked'
        );
        publishOriginalButton.hidden = !choice || choice.value !== "no";
        publishNoiseButton.hidden = !choice || choice.value !== "yes";
    }

    noiseChoiceInputs.forEach(input => {
        input.addEventListener("change", updatePublishAction);
    });

    updatePublishAction();

    recordingPublishForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        if (!recordingPublishForm.reportValidity()) return;

        const choice = recordingPublishForm.querySelector(
            'input[name="removeNoise"]:checked'
        );
        const actionButton =
            choice.value === "yes" ? publishNoiseButton : publishOriginalButton;
        const originalButtonText = actionButton.textContent.trim();
        const formData = new FormData();

        formData.append(
            "title",
            document.getElementById("recordingTitle").value.trim()
        );
        formData.append(
            "preachingDate",
            document.getElementById("preachingDate").value
        );
        formData.append(
            "description",
            document.getElementById("recordingDescription").value.trim()
        );
        formData.append(
            "type",
            document.getElementById("recordingType").value
        );
        formData.append("removeNoise", choice.value);
        formData.append(
            "mediaFile",
            document.getElementById("recordingFile").files[0]
        );
        const thumbnailFile =
            document.getElementById("recordingThumbnail").files[0];
        if (thumbnailFile) {
            formData.append("thumbnail", thumbnailFile);
        }

        publishOriginalButton.disabled = true;
        publishNoiseButton.disabled = true;
        processingProgress.hidden = choice.value !== "yes";
        processingPercent.hidden = choice.value !== "yes";
        processingProgress.value = choice.value === "yes" ? 1 : 0;
        processingPercent.textContent = choice.value === "yes" ? "1%" : "";
        actionButton.textContent = choice.value === "yes"
            ? "Removing Noise and Publishing..."
            : "Publishing...";
        publishMessage.style.color = "#64748b";
        publishMessage.textContent = choice.value === "yes"
            ? "Uploading recording before background-noise removal..."
            : "Publishing the original recording...";

        let stopProgressPolling = () => {};
        let processingAccepted = false;
        let progressId;

        function finishBackgroundProcessing(result) {
            stopProgressPolling();
            processingProgress.hidden = true;
            processingPercent.hidden = true;
            publishOriginalButton.disabled = false;
            publishNoiseButton.disabled = false;
            actionButton.textContent = originalButtonText;

            if (result.success) {
                processingProgress.value = 100;
                processingPercent.textContent = "100%";
                publishMessage.style.color = "green";
                publishMessage.textContent =
                    result.message || "Recording published with background noise removed.";
                recordingPublishForm.reset();
                updatePublishAction();

                const adminRecordingsList =
                    document.getElementById("adminRecordingsList");
                if (adminRecordingsList) {
                    loadPublishedRecordings(adminRecordingsList);
                }
                return;
            }

            publishMessage.style.color = "#d12b2b";
            publishMessage.textContent =
                result.message || "Unable to remove background noise and publish.";
        }

        try {
            if (choice.value === "yes") {
                progressId = crypto.randomUUID();
                formData.append("progressId", progressId);
            }

            const response = await fetch("/api/media/recordings", {
                method: "POST",
                body: formData
            });
            const contentType = response.headers.get("content-type") || "";

            if (!contentType.includes("application/json")) {
                throw new Error(
                    "The publishing service did not return a valid response."
                );
            }

            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to publish recording.");
            }

            if (choice.value === "yes" && result.processing) {
                processingAccepted = true;
                publishMessage.textContent = result.message;
                stopProgressPolling = startRecordingProgressPolling(
                    progressId,
                    processingProgress,
                    processingPercent,
                    error => finishBackgroundProcessing({
                        success: false,
                        message: error.message ||
                            "Unable to load processing progress."
                    }),
                    finishBackgroundProcessing
                );
                return;
            }

            publishMessage.style.color = "green";
            publishMessage.textContent = result.message;

            recordingPublishForm.reset();
            updatePublishAction();

            const adminRecordingsList =
                document.getElementById("adminRecordingsList");
            if (adminRecordingsList) {
                loadPublishedRecordings(adminRecordingsList);
            }
        } catch (error) {
            publishMessage.style.color = "#d12b2b";
            publishMessage.textContent =
                error.message || "Unable to publish recording.";
        } finally {
            if (!processingAccepted) {
                stopProgressPolling();
                processingProgress.hidden = true;
                processingPercent.hidden = true;
                publishOriginalButton.disabled = false;
                publishNoiseButton.disabled = false;
                actionButton.textContent = originalButtonText;
            }
        }
    });
}

// PUBLISHED RECORDING LISTS
function confirmRecordingDelete(title) {
    return new Promise(resolve => {
        const dialog = document.createElement("dialog");
        dialog.className = "recording-delete-dialog";

        const form = document.createElement("form");
        form.method = "dialog";

        const heading = document.createElement("h3");
        heading.textContent = "Delete recording?";
        form.appendChild(heading);

        const message = document.createElement("p");
        message.textContent =
            `Are you sure you want to delete "${title}"? This will remove the recording from the website and database.`;
        form.appendChild(message);

        const actions = document.createElement("div");
        actions.className = "recording-delete-dialog-actions";
        const cancelButton = document.createElement("button");
        cancelButton.type = "submit";
        cancelButton.value = "cancel";
        cancelButton.textContent = "Cancel";
        const yesButton = document.createElement("button");
        yesButton.type = "submit";
        yesButton.value = "yes";
        yesButton.className = "recording-delete-button";
        yesButton.textContent = "Yes, Delete";
        actions.append(cancelButton, yesButton);
        form.appendChild(actions);
        dialog.appendChild(form);

        dialog.addEventListener("close", () => {
            const confirmed = dialog.returnValue === "yes";
            dialog.remove();
            resolve(confirmed);
        }, { once: true });

        document.body.appendChild(dialog);
        dialog.showModal();
    });
}

let publishedRecordingCache = null;

function createRecordingUnlockForm(recording, container) {
    const form = document.createElement("form");
    form.className = "recording-unlock-form";

    const inputId = `recording-code-${recording.id}`;
    const label = document.createElement("label");
    label.htmlFor = inputId;
    label.textContent = "Enter this recording's 8-digit code";

    const passwordField = document.createElement("div");
    passwordField.className = "password-field";

    const input = document.createElement("input");
    input.id = inputId;
    input.type = "password";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.pattern = "[0-9]{8}";
    input.minLength = 8;
    input.maxLength = 8;
    input.required = true;

    const visibilityButton = document.createElement("button");
    visibilityButton.type = "button";
    visibilityButton.className = "toggle-password";
    visibilityButton.setAttribute("aria-label", "Show recording code");
    visibilityButton.innerHTML = '<i data-lucide="eye"></i>';
    visibilityButton.addEventListener("click", () => {
        togglePassword(inputId, visibilityButton);
    });
    passwordField.append(input, visibilityButton);

    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = "Unlock Recording";

    const emailButton = document.createElement("button");
    emailButton.type = "button";
    emailButton.className = "recording-code-email-button";
    emailButton.textContent = "Email this code to my account";

    const message = document.createElement("p");
    message.className = "recording-unlock-message";
    message.setAttribute("role", "status");
    message.setAttribute("aria-live", "polite");

    const emailMessage = document.createElement("p");
    emailMessage.className = "recording-unlock-message";
    emailMessage.setAttribute("role", "status");
    emailMessage.setAttribute("aria-live", "polite");

    form.append(
        label,
        passwordField,
        button,
        message,
        emailButton,
        emailMessage
    );
    form.addEventListener("submit", async event => {
        event.preventDefault();
        button.disabled = true;
        message.textContent = "Checking code...";

        try {
            const response = await fetch(
                `/api/recordings/${encodeURIComponent(recording.id)}/access-code`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({ code: input.value.trim() })
                }
            );
            const contentType = response.headers.get("content-type") || "";
            if (!contentType.includes("application/json")) {
                throw new Error("Unable to verify this recording code.");
            }

            const result = await response.json();
            if (!response.ok) {
                throw new Error(
                    result.message || "Unable to unlock this recording."
                );
            }

            publishedRecordingCache = null;
            await loadPublishedRecordings(container);
        } catch (error) {
            message.textContent =
                error.message || "Unable to unlock this recording.";
            button.disabled = false;
        }
    });

    emailButton.addEventListener("click", async () => {
        emailButton.disabled = true;
        emailButton.textContent = "Sending code...";
        emailMessage.textContent = "";

        try {
            const response = await fetch(
                `/api/recordings/${encodeURIComponent(recording.id)}/access-code/email`,
                { method: "POST" }
            );
            const contentType = response.headers.get("content-type") || "";
            if (!contentType.includes("application/json")) {
                throw new Error("Unable to email this recording code.");
            }

            const result = await response.json();
            if (!response.ok) {
                throw new Error(
                    result.message || "Unable to email this recording code."
                );
            }

            emailMessage.textContent = result.message;
        } catch (error) {
            emailMessage.textContent =
                error.message || "Unable to email this recording code.";
        } finally {
            emailButton.disabled = false;
            emailButton.textContent = "Email this code to my account";
        }
    });

    return form;
}

function appendRecordingPlayer(card, recording, audioThumbnail, isMediaAdmin) {
    const player = document.createElement(
        recording.type === "video" ? "video" : "audio"
    );
    player.controls = true;
    player.preload = "metadata";
    player.src =
        `/api/recordings/${encodeURIComponent(recording.id)}/media`;
    if (recording.type === "video") {
        player.playsInline = true;
    }
    if (!isMediaAdmin) {
        player.setAttribute("controlsList", "nodownload");
        player.addEventListener("contextmenu", event => {
            event.preventDefault();
        });
        player.addEventListener("dragstart", event => {
            event.preventDefault();
        });
        if (recording.type === "video") {
            player.disablePictureInPicture = true;
        }
    } else {
        player.disablePictureInPicture = false;
    }
    if (recording.type === "video") {
        card.appendChild(player);
    } else {
        const audioPlayer = document.createElement("div");
        audioPlayer.className = "audio-recording-player";
        const compactDisc = document.createElement("span");
        compactDisc.className = "audio-compact-disc";
        if (audioThumbnail) {
            compactDisc.classList.add("has-thumbnail");
            audioThumbnail.classList.add("audio-disc-thumbnail");
            audioThumbnail.alt = "";
            compactDisc.setAttribute("role", "img");
            compactDisc.setAttribute(
                "aria-label",
                `${recording.title} thumbnail`
            );
            audioThumbnail.addEventListener("error", () => {
                compactDisc.classList.remove("has-thumbnail");
                compactDisc.removeAttribute("role");
                compactDisc.removeAttribute("aria-label");
                compactDisc.setAttribute("aria-hidden", "true");
            }, { once: true });
            compactDisc.appendChild(audioThumbnail);
        } else {
            compactDisc.setAttribute("aria-hidden", "true");
        }
        audioPlayer.append(compactDisc, player);
        player.addEventListener("play", () => {
            audioPlayer.classList.add("is-playing");
        });
        const stopDisc = () => {
            audioPlayer.classList.remove("is-playing");
        };
        player.addEventListener("pause", stopDisc);
        player.addEventListener("ended", stopDisc);
        card.appendChild(audioPlayer);
    }
}

async function loadPublishedRecordings(container) {
    const isMediaAdmin = container.id === "adminRecordingsList";
    container.setAttribute("aria-busy", "true");

    try {
        let recordings;
        if (!isMediaAdmin && publishedRecordingCache !== null) {
            recordings = publishedRecordingCache.slice();
        } else {
            const response = await fetch(
                "/api/recordings",
                { cache: "no-store" }
            );
            const contentType = response.headers.get("content-type") || "";

            if (!contentType.includes("application/json")) {
                throw new Error("Unable to load published recordings.");
            }

            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to load recordings.");
            }
            if (!Array.isArray(result.recordings)) {
                throw new Error("The recordings service returned an invalid list.");
            }
            recordings = result.recordings;
            if (!isMediaAdmin) {
                publishedRecordingCache = recordings.slice();
            }
        }
        if (
            isMediaAdmin &&
            recordings.some(recording => !recording.recording_code)
        ) {
            throw new Error("A recording is missing its access code.");
        }

        if (container.id === "publishedRecordings") {
            const search = document.getElementById("recordingSearch");
            const sort = document.getElementById("recordingSort");
            const query = search ? search.value.trim().toLocaleLowerCase() : "";
            const sortBy = sort ? sort.value : "recent";
            if (query) {
                recordings = recordings.filter(recording =>
                    recording.title.toLocaleLowerCase().includes(query)
                );
            }
            recordings.sort((left, right) => {
                if (sortBy === "az") {
                    return left.title.localeCompare(
                        right.title,
                        undefined,
                        { sensitivity: "base" }
                    );
                }
                const leftDate = left.preaching_date || "";
                const rightDate = right.preaching_date || "";
                return sortBy === "oldest"
                    ? leftDate.localeCompare(rightDate)
                    : rightDate.localeCompare(leftDate);
            });
        }

        container.replaceChildren();
        if (isMediaAdmin) {
            const adminMessage =
                document.getElementById("adminRecordingMessage");
            if (adminMessage) {
                adminMessage.textContent = "";
                adminMessage.style.color = "";
            }
        }

        if (!recordings.length) {
            const search = document.getElementById("recordingSearch");
            container.textContent = !isMediaAdmin && search && search.value.trim()
                ? "No messages match your search."
                : "No recordings have been published yet.";
            return true;
        }

        recordings.forEach(recording => {
            const card = document.createElement("article");
            card.className = "recording-card";
            let audioThumbnail;

            if (recording.has_thumbnail) {
                const thumbnail = document.createElement("img");
                thumbnail.className = "recording-thumbnail";
                thumbnail.src =
                    `/api/recordings/${encodeURIComponent(recording.id)}/thumbnail`;
                thumbnail.alt = `${recording.title} thumbnail`;
                thumbnail.addEventListener("error", () => thumbnail.remove());
                if (recording.type === "video") {
                    card.appendChild(thumbnail);
                } else {
                    audioThumbnail = thumbnail;
                }
            }

            const title = document.createElement("h4");
            title.textContent = recording.title;
            card.appendChild(title);

            const metadata = document.createElement("p");
            metadata.className = "recording-meta";
            const preachingDate = new Date(
                `${recording.preaching_date}T00:00:00`
            );
            const dateText = Number.isNaN(preachingDate.getTime())
                ? ""
                : ` · Preached ${preachingDate.toLocaleDateString()}`;
            metadata.textContent =
                `${recording.type === "video" ? "Video" : "Audio"} · ` +
                `${recording.noise_removed ? "Noise removed" : "Original audio"}` +
                dateText;
            card.appendChild(metadata);

            if (recording.description) {
                const description = document.createElement("p");
                description.textContent = recording.description;
                card.appendChild(description);
            }

            if (isMediaAdmin || recording.is_unlocked) {
                appendRecordingPlayer(
                    card,
                    recording,
                    audioThumbnail,
                    isMediaAdmin
                );
            } else {
                card.appendChild(
                    createRecordingUnlockForm(recording, container)
                );
            }

            if (isMediaAdmin) {
                const recordingCode = document.createElement("p");
                recordingCode.className = "recording-item-code";
                const recordingCodeLabel = document.createElement("strong");
                recordingCodeLabel.textContent = "Recording code: ";
                const recordingCodeValue = document.createElement("code");
                recordingCodeValue.textContent = recording.recording_code;
                const recordingCodeToggle = document.createElement("button");
                recordingCodeToggle.type = "button";
                recordingCodeToggle.className = "toggle-password";
                recordingCodeToggle.setAttribute(
                    "aria-label",
                    "Hide recording code"
                );
                recordingCodeToggle.innerHTML = '<i data-lucide="eye-off"></i>';
                recordingCodeToggle.addEventListener("click", () => {
                    toggleRecordingCode(
                        recordingCodeValue,
                        recording.recording_code,
                        recordingCodeToggle
                    );
                });
                recordingCode.append(
                    recordingCodeLabel,
                    recordingCodeValue,
                    recordingCodeToggle
                );
                card.appendChild(recordingCode);

                const cardActions = document.createElement("div");
                cardActions.className = "recording-card-actions";

                const editButton = document.createElement("a");
                editButton.className = "recording-edit-button";
                editButton.textContent = "Edit";
                editButton.href =
                    `/recording-edit.html?id=${encodeURIComponent(recording.id)}`;

                const deleteButton = document.createElement("button");
                deleteButton.type = "button";
                deleteButton.className = "recording-delete-button";
                deleteButton.textContent = "Delete";
                deleteButton.addEventListener("click", async () => {
                    if (!await confirmRecordingDelete(recording.title)) {
                        return;
                    }

                    deleteButton.disabled = true;
                    const message = document.getElementById(
                        "adminRecordingMessage"
                    );
                    if (message) {
                        message.textContent = "Deleting recording...";
                    }

                    try {
                        const response = await fetch(
                            `/api/media/recordings/${encodeURIComponent(recording.id)}`,
                            { method: "DELETE" }
                        );
                        const contentType =
                            response.headers.get("content-type") || "";
                        if (!contentType.includes("application/json")) {
                            throw new Error("Unable to delete this recording.");
                        }
                        const result = await response.json();
                        if (!response.ok) {
                            throw new Error(
                                result.message || "Unable to delete recording."
                            );
                        }
                        if (message) message.textContent = result.message;
                        await loadPublishedRecordings(container);
                    } catch (error) {
                        if (message) {
                            message.textContent =
                                error.message || "Unable to delete recording.";
                        }
                        deleteButton.disabled = false;
                    }
                });

                cardActions.appendChild(editButton);
                cardActions.appendChild(deleteButton);
                card.appendChild(cardActions);
            }

            container.appendChild(card);
        });
        if (window.lucide) {
            lucide.createIcons();
        }
        return true;
    } catch (error) {
        container.textContent =
            error.message || "Unable to load published recordings.";
        if (isMediaAdmin) {
            const adminMessage =
                document.getElementById("adminRecordingMessage");
            if (adminMessage) {
                adminMessage.style.color = "#d12b2b";
                adminMessage.textContent =
                    error.message || "Unable to load published recordings.";
            }
        }
        return false;
    } finally {
        container.setAttribute("aria-busy", "false");
    }
}

const publishedRecordings =
    document.getElementById("publishedRecordings");
const adminRecordingsList =
    document.getElementById("adminRecordingsList");

if (publishedRecordings) {
    loadPublishedRecordings(publishedRecordings);
}
const recordingSearch = document.getElementById("recordingSearch");
const recordingSort = document.getElementById("recordingSort");
if (publishedRecordings && recordingSearch && recordingSort) {
    recordingSearch.addEventListener("input", () => {
        loadPublishedRecordings(publishedRecordings);
    });
    recordingSort.addEventListener("change", () => {
        loadPublishedRecordings(publishedRecordings);
    });
}

if (adminRecordingsList) {
    loadPublishedRecordings(adminRecordingsList);
}
const refreshAdminRecordingsButton =
    document.getElementById("refreshAdminRecordings");
if (refreshAdminRecordingsButton && adminRecordingsList) {
    refreshAdminRecordingsButton.addEventListener("click", async () => {
        refreshAdminRecordingsButton.disabled = true;
        const message = document.getElementById("adminRecordingMessage");
        if (message) {
            message.textContent = "Refreshing recordings...";
        }
        try {
            publishedRecordingCache = null;
            const refreshed = await loadPublishedRecordings(adminRecordingsList);
            if (message && refreshed) {
                message.textContent = "Recordings refreshed.";
            }
        } finally {
            refreshAdminRecordingsButton.disabled = false;
        }
    });
}
if (adminRecordingsList) {
    const message = document.getElementById("adminRecordingMessage");
    const query = new URLSearchParams(window.location.search);
    if (message && query.has("recordingUpdated")) {
        message.textContent = "Recording changes saved.";
    } else if (message && query.has("recordingDeleted")) {
        message.textContent = "Recording deleted.";
    }
}

const recordingEditPageForm =
    document.getElementById("recordingEditPageForm");

if (recordingEditPageForm) {
    const editPageMessage =
        document.getElementById("recordingEditPageMessage");
    const recordingId =
        new URLSearchParams(window.location.search).get("id");
    const saveButton =
        document.getElementById("saveRecordingChanges");
    const deleteButton =
        document.getElementById("deleteRecordingFromEdit");
    const processingProgress =
        document.getElementById("recordingEditProcessingProgress");
    const processingPercent =
        document.getElementById("recordingEditProcessingPercent");
    let currentRecording;

    function setEditPageMessage(text, isError) {
        editPageMessage.textContent = text;
        editPageMessage.style.color = isError ? "#d12b2b" : "#64748b";
    }

    async function requestRecordingDelete() {
        if (!await confirmRecordingDelete(currentRecording.title)) {
            return;
        }

        deleteButton.disabled = true;
        setEditPageMessage("Deleting recording...", false);
        try {
            const response = await fetch(
                `/api/media/recordings/${encodeURIComponent(recordingId)}`,
                { method: "DELETE" }
            );
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to delete recording.");
            }
            window.location.href = "/media-admin.html?recordingDeleted=1";
        } catch (error) {
            setEditPageMessage(
                error.message || "Unable to delete recording.",
                true
            );
            deleteButton.disabled = false;
        }
    }

    if (!recordingId) {
        setEditPageMessage("No recording was selected to edit.", true);
    } else {
        fetch("/api/recordings")
            .then(async response => {
                const result = await response.json();
                if (!response.ok) {
                    throw new Error(result.message || "Unable to load recording.");
                }
                currentRecording = result.recordings.find(
                    recording => recording.id === recordingId
                );
                if (!currentRecording) {
                    throw new Error("Recording not found.");
                }

                recordingEditPageForm.elements.title.value =
                    currentRecording.title;
                recordingEditPageForm.elements.preachingDate.value =
                    currentRecording.preaching_date || "";
                recordingEditPageForm.elements.description.value =
                    currentRecording.description || "";
                recordingEditPageForm.elements.type.value =
                    currentRecording.type;
                recordingEditPageForm.hidden = false;
                setEditPageMessage("", false);
            })
            .catch(error => {
                setEditPageMessage(
                    error.message || "Unable to load recording.",
                    true
                );
            });
    }

    deleteButton.addEventListener("click", () => {
        if (currentRecording) requestRecordingDelete();
    });

    recordingEditPageForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!currentRecording || !recordingEditPageForm.reportValidity()) {
            return;
        }

        saveButton.disabled = true;
        deleteButton.disabled = true;
        const removeNoise = recordingEditPageForm.elements.removeNoise.checked;
        processingProgress.hidden = !removeNoise;
        processingPercent.hidden = !removeNoise;
        processingProgress.value = removeNoise ? 1 : 0;
        processingPercent.textContent = removeNoise ? "1%" : "";
        setEditPageMessage(
            removeNoise
                ? "Removing background noise. This may take a while..."
                : "Saving recording changes...",
            false
        );

        let stopProgressPolling = () => {};
        let processingAccepted = false;
        let progressId;

        function finishBackgroundUpdate(result) {
            stopProgressPolling();
            processingProgress.hidden = true;
            processingPercent.hidden = true;

            if (result.success) {
                processingProgress.value = 100;
                processingPercent.textContent = "100%";
                setEditPageMessage(
                    result.message || "Recording updated and background noise removed.",
                    false
                );
                window.setTimeout(() => {
                    window.location.href = "/media-admin.html?recordingUpdated=1";
                }, 700);
                return;
            }

            setEditPageMessage(
                result.message || "Unable to remove background noise.",
                true
            );
            saveButton.disabled = false;
            deleteButton.disabled = false;
        }

        try {
            const formData = new FormData();
            formData.append(
                "title",
                recordingEditPageForm.elements.title.value.trim()
            );
            formData.append(
                "preachingDate",
                recordingEditPageForm.elements.preachingDate.value
            );
            formData.append(
                "description",
                recordingEditPageForm.elements.description.value.trim()
            );
            formData.append(
                "type",
                recordingEditPageForm.elements.type.value
            );
            const mediaFile =
                recordingEditPageForm.elements.mediaFile.files[0];
            if (mediaFile) formData.append("mediaFile", mediaFile);
            const thumbnailFile =
                recordingEditPageForm.elements.thumbnail.files[0];
            if (thumbnailFile) formData.append("thumbnail", thumbnailFile);
            if (removeNoise) {
                formData.append("removeNoise", "yes");
                progressId = crypto.randomUUID();
                formData.append("progressId", progressId);
            }

            const response = await fetch(
                `/api/media/recordings/${encodeURIComponent(recordingId)}`,
                { method: "PATCH", body: formData }
            );
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to save changes.");
            }
            if (removeNoise && result.processing) {
                processingAccepted = true;
                setEditPageMessage(result.message, false);
                stopProgressPolling = startRecordingProgressPolling(
                    progressId,
                    processingProgress,
                    processingPercent,
                    error => finishBackgroundUpdate({
                        success: false,
                        message: error.message ||
                            "Unable to load processing progress."
                    }),
                    finishBackgroundUpdate
                );
                return;
            }
            if (removeNoise) {
                processingProgress.value = 100;
                processingPercent.textContent = "100%";
            }
            processingProgress.hidden = true;
            processingPercent.hidden = true;
            setEditPageMessage(result.message || "Changes saved.", false);
            window.setTimeout(() => {
                window.location.href = "/media-admin.html?recordingUpdated=1";
            }, 700);
        } catch (error) {
            processingProgress.hidden = true;
            processingPercent.hidden = true;
            setEditPageMessage(
                error.message || "Unable to save changes.",
                true
            );
            stopProgressPolling();
            saveButton.disabled = false;
            deleteButton.disabled = false;
        } finally {
            if (!processingAccepted) stopProgressPolling();
        }
    });
}

const adminPanelButtons =
    document.querySelectorAll("[data-admin-panel-button]");
if (adminPanelButtons.length) {
    const adminPanels = document.querySelectorAll("[data-admin-panel]");
    adminPanelButtons.forEach(button => {
        button.addEventListener("click", () => {
            const selectedPanel = button.dataset.adminPanelButton;
            adminPanelButtons.forEach(panelButton => {
                const isSelected =
                    panelButton.dataset.adminPanelButton === selectedPanel;
                panelButton.classList.toggle("active", isSelected);
                panelButton.setAttribute("aria-pressed", String(isSelected));
            });
            adminPanels.forEach(panel => {
                panel.hidden = panel.dataset.adminPanel !== selectedPanel;
            });
        });
    });
}

function bindAdminPublishForm(formId, endpoint, messageId, successMessage) {
    const form = document.getElementById(formId);
    if (!form) return;

    const message = document.getElementById(messageId);
    const submitButton = form.querySelector('button[type="submit"]');
    const publishButtonText = submitButton.textContent.trim();
    const cancelButton = document.getElementById(
        formId === "devotionPublishForm"
            ? "cancelDevotionEdit"
            : "cancelEventEdit"
    );
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;

        const editingId = form.dataset.editId;
        const isEventForm = formId === "eventPublishForm";
        submitButton.disabled = true;
        message.style.color = "#64748b";
        message.textContent = editingId ? "Saving changes..." : "Publishing...";

        try {
            const values = Object.fromEntries(new FormData(form).entries());
            if (isEventForm) {
                const eventDate = new Date(values.eventDate);
                if (Number.isNaN(eventDate.getTime())) {
                    throw new Error("Choose a valid event date and time.");
                }
                values.eventDate = eventDate.toISOString();
            }

            const requestBody = isEventForm
                ? new FormData(form)
                : JSON.stringify(values);
            if (isEventForm) {
                requestBody.set("eventDate", values.eventDate);
                if (!form.elements.thumbnail.files[0]) {
                    requestBody.delete("thumbnail");
                }
            }
            const requestUrl = editingId
                ? `${endpoint}/${encodeURIComponent(editingId)}`
                : endpoint;
            const response = await fetch(requestUrl, {
                method: editingId ? "PATCH" : "POST",
                headers: isEventForm
                    ? undefined
                    : { "Content-Type": "application/json" },
                body: requestBody
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to save content.");
            }

            message.style.color = "green";
            message.textContent = result.message ||
                (editingId ? "Changes saved." : successMessage);
            form.reset();
            delete form.dataset.editId;
            submitButton.textContent = publishButtonText;
            if (cancelButton) cancelButton.hidden = true;
            if (formId === "devotionPublishForm") loadAdminDevotions();
            if (isEventForm) loadAdminEvents();
        } catch (error) {
            message.style.color = "#d12b2b";
            message.textContent = error.message || "Unable to save content.";
        } finally {
            submitButton.disabled = false;
        }
    });
}

bindAdminPublishForm(
    "devotionPublishForm",
    "/api/media/devotion",
    "devotionPublishMessage",
    "Daily devotion published."
);
bindAdminPublishForm(
    "eventPublishForm",
    "/api/media/events",
    "eventPublishMessage",
    "Event published."
);

function confirmContentDelete(type, title) {
    return new Promise(resolve => {
        const dialog = document.createElement("dialog");
        dialog.className = "recording-delete-dialog";
        const form = document.createElement("form");
        form.method = "dialog";
        const heading = document.createElement("h3");
        heading.textContent = `Delete ${type}?`;
        const message = document.createElement("p");
        message.textContent =
            `Are you sure you want to delete "${title}"?`;
        const actions = document.createElement("div");
        actions.className = "recording-delete-dialog-actions";
        const cancel = document.createElement("button");
        cancel.type = "submit";
        cancel.value = "cancel";
        cancel.textContent = "Cancel";
        const yes = document.createElement("button");
        yes.type = "submit";
        yes.value = "yes";
        yes.className = "recording-delete-button";
        yes.textContent = "Yes, Delete";
        actions.append(cancel, yes);
        form.append(heading, message, actions);
        dialog.appendChild(form);
        dialog.addEventListener("close", () => {
            const confirmed = dialog.returnValue === "yes";
            dialog.remove();
            resolve(confirmed);
        }, { once: true });
        document.body.appendChild(dialog);
        dialog.showModal();
    });
}

function resetAdminContentForm(formId, messageId, publishButtonText) {
    const form = document.getElementById(formId);
    if (!form) return;
    form.reset();
    delete form.dataset.editId;
    form.querySelector('button[type="submit"]').textContent = publishButtonText;
    document.getElementById(
        formId === "devotionPublishForm"
            ? "cancelDevotionEdit"
            : "cancelEventEdit"
    ).hidden = true;
    document.getElementById(messageId).textContent = "";
}

async function loadAdminDevotions() {
    const list = document.getElementById("adminDevotionsList");
    if (!list) return;
    try {
        const response = await fetch("/api/media/devotions");
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.message || "Unable to load devotions.");
        }
        list.replaceChildren();
        if (!result.devotions.length) {
            list.textContent = "No devotions have been published.";
            return;
        }

        result.devotions.forEach(devotion => {
            const card = document.createElement("article");
            card.className = "admin-content-card";
            const title = document.createElement("h4");
            title.textContent = `${devotion.devotion_date} - ${devotion.title}`;
            card.appendChild(title);
            const detail = document.createElement("p");
            detail.textContent = devotion.scripture_reference || devotion.message;
            card.appendChild(detail);
            const actions = document.createElement("div");
            actions.className = "admin-content-actions";
            const edit = document.createElement("button");
            edit.type = "button";
            edit.textContent = "Edit";
            edit.addEventListener("click", () => {
                const form = document.getElementById("devotionPublishForm");
                form.dataset.editId = devotion.id;
                form.elements.devotionDate.value = devotion.devotion_date;
                form.elements.title.value = devotion.title;
                form.elements.scriptureReference.value =
                    devotion.scripture_reference || "";
                form.elements.scriptureText.value =
                    devotion.scripture_text || "";
                form.elements.message.value = devotion.message;
                form.elements.prayer.value = devotion.prayer || "";
                form.querySelector('button[type="submit"]').textContent =
                    "Save Devotion Changes";
                document.getElementById("cancelDevotionEdit").hidden = false;
                document.getElementById("devotionPublishMessage").textContent = "";
                form.scrollIntoView({ behavior: "smooth", block: "start" });
            });
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "recording-delete-button";
            remove.textContent = "Delete";
            remove.addEventListener("click", async () => {
                if (!await confirmContentDelete("devotion", devotion.title)) return;
                remove.disabled = true;
                try {
                    const response = await fetch(
                        `/api/media/devotions/${encodeURIComponent(devotion.id)}`,
                        { method: "DELETE" }
                    );
                    const result = await response.json();
                    if (!response.ok) {
                        throw new Error(result.message || "Unable to delete devotion.");
                    }
                    loadAdminDevotions();
                } catch (error) {
                    remove.disabled = false;
                    window.alert(error.message || "Unable to delete devotion.");
                }
            });
            actions.append(edit, remove);
            card.appendChild(actions);
            list.appendChild(card);
        });
    } catch (error) {
        list.textContent = error.message || "Unable to load devotions.";
    }
}

async function loadAdminEvents() {
    const list = document.getElementById("adminEventsList");
    if (!list) return;
    try {
        const response = await fetch("/api/events");
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.message || "Unable to load events.");
        }
        list.replaceChildren();
        if (!result.events.length) {
            list.textContent = "No events have been published.";
            return;
        }

        result.events.forEach(event => {
            const card = document.createElement("article");
            card.className = "admin-content-card";
            if (event.has_thumbnail) {
                const image = document.createElement("img");
                image.src = `/api/events/${encodeURIComponent(event.id)}/thumbnail`;
                image.alt = `${event.title} thumbnail`;
                card.appendChild(image);
            }
            const title = document.createElement("h4");
            title.textContent = event.title;
            card.appendChild(title);
            const details = document.createElement("p");
            const date = new Date(event.event_date);
            details.textContent = [
                Number.isNaN(date.getTime()) ? "" : date.toLocaleString(),
                event.venue
            ].filter(Boolean).join(" | ");
            card.appendChild(details);
            const actions = document.createElement("div");
            actions.className = "admin-content-actions";
            const edit = document.createElement("button");
            edit.type = "button";
            edit.textContent = "Edit";
            edit.addEventListener("click", () => {
                const form = document.getElementById("eventPublishForm");
                form.dataset.editId = event.id;
                form.elements.title.value = event.title;
                form.elements.venue.value = event.venue || "";
                form.elements.description.value = event.description || "";
                const localDate = new Date(event.event_date);
                form.elements.eventDate.value =
                    `${localDate.getFullYear()}-${String(localDate.getMonth() + 1).padStart(2, "0")}-${String(localDate.getDate()).padStart(2, "0")}T${String(localDate.getHours()).padStart(2, "0")}:${String(localDate.getMinutes()).padStart(2, "0")}`;
                form.elements.thumbnail.value = "";
                form.querySelector('button[type="submit"]').textContent =
                    "Save Event Changes";
                document.getElementById("cancelEventEdit").hidden = false;
                document.getElementById("eventPublishMessage").textContent = "";
                form.scrollIntoView({ behavior: "smooth", block: "start" });
            });
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "recording-delete-button";
            remove.textContent = "Delete";
            remove.addEventListener("click", async () => {
                if (!await confirmContentDelete("event", event.title)) return;
                remove.disabled = true;
                try {
                    const response = await fetch(
                        `/api/media/events/${encodeURIComponent(event.id)}`,
                        { method: "DELETE" }
                    );
                    const result = await response.json();
                    if (!response.ok) {
                        throw new Error(result.message || "Unable to delete event.");
                    }
                    loadAdminEvents();
                } catch (error) {
                    remove.disabled = false;
                    window.alert(error.message || "Unable to delete event.");
                }
            });
            actions.append(edit, remove);
            card.appendChild(actions);
            list.appendChild(card);
        });
    } catch (error) {
        list.textContent = error.message || "Unable to load events.";
    }
}

const cancelDevotionEdit = document.getElementById("cancelDevotionEdit");
if (cancelDevotionEdit) {
    cancelDevotionEdit.addEventListener("click", () => resetAdminContentForm(
        "devotionPublishForm",
        "devotionPublishMessage",
        "Publish Devotion"
    ));
    loadAdminDevotions();
}
const cancelEventEdit = document.getElementById("cancelEventEdit");
if (cancelEventEdit) {
    cancelEventEdit.addEventListener("click", () => resetAdminContentForm(
        "eventPublishForm",
        "eventPublishMessage",
        "Publish Event"
    ));
    loadAdminEvents();
}

const dailyDevotion = document.getElementById("dailyDevotion");
if (dailyDevotion) {
    fetch("/api/devotion")
        .then(async response => {
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to load daily devotion.");
            }

            if (!result.devotion) {
                document.getElementById("devotionTitle").textContent =
                    "No daily devotion has been posted yet.";
                return;
            }

            const devotion = result.devotion;
            document.getElementById("devotionTitle").textContent =
                devotion.title;
            const date = new Date(`${devotion.devotion_date}T00:00:00`);
            document.getElementById("devotionDate").textContent =
                Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();

            const scriptureSection =
                document.getElementById("devotionScriptureSection");
            const reference =
                document.getElementById("devotionScriptureReference");
            const scriptureText =
                document.getElementById("devotionScriptureText");
            reference.textContent = devotion.scripture_reference || "";
            scriptureText.textContent = devotion.scripture_text || "";
            scriptureSection.hidden =
                !devotion.scripture_reference && !devotion.scripture_text;

            const messageSection =
                document.getElementById("devotionMessageSection");
            document.getElementById("devotionMessage").textContent =
                devotion.message;
            messageSection.hidden = !devotion.message;

            const prayerSection =
                document.getElementById("devotionPrayerSection");
            document.getElementById("devotionPrayer").textContent =
                devotion.prayer || "";
            prayerSection.hidden = !devotion.prayer;
        })
        .catch(error => {
            document.getElementById("devotionTitle").textContent =
                error.message || "Unable to load daily devotion.";
        });
}

const upcomingEvents = document.getElementById("upcomingEvents");
if (upcomingEvents) {
    fetch("/api/events")
        .then(async response => {
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to load events.");
            }

            const upcoming = result.events.filter(event =>
                Date.parse(event.event_date) >= Date.now()
            );
            upcomingEvents.replaceChildren();
            if (!upcoming.length) {
                upcomingEvents.textContent =
                    "No upcoming events have been posted.";
                return;
            }

            upcoming.forEach(event => {
                const card = document.createElement("article");
                card.className = "published-event-card";
                if (event.has_thumbnail) {
                    const image = document.createElement("img");
                    image.src =
                        `/api/events/${encodeURIComponent(event.id)}/thumbnail`;
                    image.alt = `${event.title} thumbnail`;
                    card.appendChild(image);
                }
                const title = document.createElement("h4");
                title.textContent = event.title;
                card.appendChild(title);

                const date = new Date(event.event_date);
                const dateText = document.createElement("p");
                dateText.className = "recording-meta";
                dateText.textContent = Number.isNaN(date.getTime())
                    ? ""
                    : date.toLocaleString();
                card.appendChild(dateText);

                if (event.venue) {
                    const venue = document.createElement("p");
                    venue.textContent = `Venue: ${event.venue}`;
                    card.appendChild(venue);
                }
                if (event.description) {
                    const description = document.createElement("p");
                    description.textContent = event.description;
                    card.appendChild(description);
                }
                upcomingEvents.appendChild(card);
            });
        })
        .catch(error => {
            upcomingEvents.textContent =
                error.message || "Unable to load events.";
        });
}

const financialAdminLoginForm =
    document.getElementById("financialAdminLoginForm");
if (financialAdminLoginForm) {
    financialAdminLoginForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!financialAdminLoginForm.reportValidity()) return;

        const button = document.getElementById("financialAdminLoginButton");
        const message = document.getElementById("financialAdminLoginMessage");
        button.disabled = true;
        button.textContent = "Signing in...";
        message.textContent = "";
        try {
            const response = await fetch("/api/financial-admin-login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: financialAdminLoginForm.elements.name.value.trim(),
                    password: financialAdminLoginForm.elements.password.value
                })
            });
            const contentType = response.headers.get("content-type") || "";
            if (!contentType.includes("application/json")) {
                throw new Error(
                    "The financial admin login service is unavailable. Restart the K.S.G.C server with node server.js and open this page through that server."
                );
            }
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Unable to sign in.");
            }
            window.location.href = result.redirect;
        } catch (error) {
            message.style.color = "#b42318";
            message.textContent = error.message || "Unable to sign in.";
        } finally {
            button.disabled = false;
            button.textContent = "Sign In";
        }
    });
}

const financialPortal = document.querySelector(".financial-shell");
if (financialPortal) {
    const financialMessage =
        document.getElementById("financialGlobalMessage");
    const navButtons =
        document.querySelectorAll("[data-financial-view]");
    const panels =
        document.querySelectorAll("[data-financial-panel]");
    const heading =
        document.getElementById("financialPageHeading");
    const financialViewTitles = {
        dashboard: "K.S.G.C Financial Overview",
        offerings: "Offering Management",
        tithes: "Tithe Management",
        donations: "Donations",
        expenses: "Expense Management",
        transactions: "All Transactions",
        reports: "Financial Reports",
        settings: "Settings and Accountability"
    };
    let idleTimer;

    function showFinancialMessage(text, isError = false) {
        financialMessage.textContent = text;
        financialMessage.classList.toggle("is-error", isError);
        financialMessage.classList.toggle("is-success", !isError && Boolean(text));
    }

    function formatFinancialAmount(amountKobo) {
        return new Intl.NumberFormat("en-NG", {
            style: "currency",
            currency: "NGN",
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }).format(Number(amountKobo || 0) / 100);
    }

    function formatFinancialDate(dateValue) {
        const date = new Date(`${dateValue}T00:00:00`);
        return Number.isNaN(date.getTime()) ? dateValue : date.toLocaleDateString();
    }

    async function financialRequest(url, options = {}) {
        const response = await fetch(url, {
            credentials: "same-origin",
            ...options
        });
        const contentType = response.headers.get("content-type") || "";
        const result = contentType.includes("application/json")
            ? await response.json()
            : {};
        if (response.status === 401) {
            window.location.replace("/financial-admin-login-portal.html");
            throw new Error(result.message || "Your financial admin session has expired.");
        }
        if (!response.ok) {
            throw new Error(result.message || "Financial portal request failed.");
        }
        return result;
    }

    function resetFinancialIdleTimer() {
        window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(async () => {
            try {
                await fetch("/api/financial/logout", { method: "POST" });
            } catch (error) {
                console.error("Automatic financial logout failed:", error);
            } finally {
                window.location.replace("/financial-admin-login-portal.html?sessionExpired=1");
            }
        }, 15 * 60 * 1000);
    }

    ["pointerdown", "keydown", "touchstart", "scroll"].forEach(eventName => {
        document.addEventListener(eventName, resetFinancialIdleTimer, {
            passive: true
        });
    });

    function createFinancialTable(headers, rows, emptyMessage) {
        const wrapper = document.createElement("div");
        wrapper.className = "financial-table-overflow";
        const table = document.createElement("table");
        table.className = "financial-table";
        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");
        headers.forEach(headerText => {
            const cell = document.createElement("th");
            cell.scope = "col";
            cell.textContent = headerText;
            headerRow.appendChild(cell);
        });
        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");
        if (!rows.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");
            cell.colSpan = headers.length;
            cell.className = "financial-empty-row";
            cell.textContent = emptyMessage;
            row.appendChild(cell);
            tbody.appendChild(row);
        } else {
            rows.forEach(rowData => {
                const row = document.createElement("tr");
                rowData.forEach(value => {
                    const cell = document.createElement("td");
                    if (value instanceof Node) {
                        cell.appendChild(value);
                    } else {
                        cell.textContent = String(value ?? "");
                    }
                    row.appendChild(cell);
                });
                tbody.appendChild(row);
            });
        }
        table.appendChild(tbody);
        wrapper.appendChild(table);
        return wrapper;
    }

    function formatFinancialType(type) {
        return {
            offering: "Offering",
            tithe: "Tithe",
            donation: "Donation",
            expense: "Expense"
        }[type] || type;
    }

    function openFinancialEdit(transaction) {
        const dialog = document.getElementById("financialEditDialog");
        const form = document.getElementById("financialEditForm");
        form.reset();
        form.dataset.transactionId = transaction.id;
        form.elements.type.value = transaction.type;
        form.elements.amount.value =
            (transaction.amount_kobo / 100).toFixed(2);
        form.elements.transactionDate.value = transaction.transaction_date;
        form.elements.service.value = transaction.service || "";
        form.elements.category.value = transaction.category || "";
        form.elements.contributorName.value =
            transaction.contributor_name || "";
        form.elements.description.value = transaction.description || "";
        form.elements.correctionReason.value = "";
        dialog.showModal();
    }

    function renderFinancialTransactions(container, transactions, options = {}) {
        const showContributor = options.showContributor === true;
        const showActions = options.showActions === true;
        const headers = [
            "Date", "Type", "Amount", "Service / category"
        ];
        if (showContributor) headers.push("Contributor");
        headers.push("Description", "Recorded by", "Status");
        if (showActions) headers.push("Actions");

        const rows = transactions.map(transaction => {
            const detail = transaction.type === "offering"
                ? transaction.service
                : transaction.category;
            const values = [
                formatFinancialDate(transaction.transaction_date),
                formatFinancialType(transaction.type),
                formatFinancialAmount(transaction.amount_kobo),
                detail || "—"
            ];
            if (showContributor) {
                values.push(transaction.contributor_name || "Private / not entered");
            }
            values.push(
                transaction.description || "—",
                transaction.recorded_by || "—",
                transaction.status === "active"
                    ? "Active"
                    : transaction.superseded_by
                        ? "Corrected"
                        : "Voided"
            );
            if (showActions) {
                const actions = document.createElement("div");
                actions.className = "financial-row-actions";
                if (transaction.status === "active") {
                    const editButton = document.createElement("button");
                    editButton.type = "button";
                    editButton.textContent = "Edit";
                    editButton.addEventListener("click", () => {
                        openFinancialEdit(transaction);
                    });
                    const deleteButton = document.createElement("button");
                    deleteButton.type = "button";
                    deleteButton.className = "financial-danger-button";
                    deleteButton.textContent = "Delete";
                    deleteButton.addEventListener("click", async () => {
                        const confirmed = window.confirm(
                            `Delete this ${formatFinancialType(transaction.type).toLowerCase()} of ${formatFinancialAmount(transaction.amount_kobo)} from active records? It will remain in the audit history.`
                        );
                        if (!confirmed) return;
                        deleteButton.disabled = true;
                        try {
                            const result = await financialRequest(
                                `/api/financial/transactions/${encodeURIComponent(transaction.id)}`,
                                { method: "DELETE" }
                            );
                            showFinancialMessage(result.message);
                            await refreshFinancialData();
                        } catch (error) {
                            showFinancialMessage(
                                error.message || "Unable to delete transaction.",
                                true
                            );
                            deleteButton.disabled = false;
                        }
                    });
                    actions.append(editButton, deleteButton);
                } else {
                    actions.textContent = "—";
                }
                values.push(actions);
            }
            return values;
        });

        container.replaceChildren(createFinancialTable(
            headers,
            rows,
            "No financial transactions match this view."
        ));
    }

    async function loadFinancialHistory(type, containerId, options = {}) {
        const container = document.getElementById(containerId);
        if (!container) return;
        container.textContent = "Loading transactions...";
        const query = new URLSearchParams();
        if (type) query.set("type", type);
        if (options.from) query.set("from", options.from);
        if (options.to) query.set("to", options.to);
        if (options.includeVoided) query.set("includeVoided", "true");
        try {
            const result = await financialRequest(
                `/api/financial/transactions?${query.toString()}`
            );
            renderFinancialTransactions(container, result.transactions, {
                showActions: options.showActions !== false,
                showContributor: options.showContributor === true
            });
            if (type === "tithe") {
                document.getElementById("financialTitheSummary").textContent =
                    `${result.activeCount} active tithe record(s) · ${formatFinancialAmount(result.activeTotalKobo)}`;
            }
        } catch (error) {
            container.textContent = error.message || "Unable to load transactions.";
        }
    }

    function renderFinancialChart(monthlyRows) {
        const chart = document.getElementById("financialMonthlyChart");
        const data = new Map(monthlyRows.map(row => [row.month, row]));
        const months = [];
        const firstMonth = new Date();
        firstMonth.setUTCDate(1);
        firstMonth.setUTCMonth(firstMonth.getUTCMonth() - 5);
        for (let offset = 0; offset < 6; offset += 1) {
            const month = new Date(firstMonth);
            month.setUTCMonth(firstMonth.getUTCMonth() + offset);
            const key = month.toISOString().slice(0, 7);
            months.push({
                key,
                label: month.toLocaleDateString(undefined, {
                    month: "short",
                    year: "2-digit",
                    timeZone: "UTC"
                }),
                income: Number(data.get(key)?.income_kobo || 0),
                expenses: Number(data.get(key)?.expenses_kobo || 0)
            });
        }
        const maxValue = Math.max(
            1,
            ...months.map(month => Math.max(month.income, month.expenses))
        );
        chart.replaceChildren();
        months.forEach(month => {
            const group = document.createElement("div");
            group.className = "financial-chart-month";
            const label = document.createElement("strong");
            label.textContent = month.label;
            const bars = document.createElement("div");
            bars.className = "financial-chart-bars";
            [
                ["income", month.income, "Income"],
                ["expense", month.expenses, "Expenses"]
            ].forEach(([kind, value, labelText]) => {
                const bar = document.createElement("span");
                bar.className = `financial-chart-bar ${kind}`;
                bar.style.width = `${Math.max(0, value / maxValue * 100)}%`;
                bar.setAttribute(
                    "aria-label",
                    `${labelText}: ${formatFinancialAmount(value)}`
                );
                bars.appendChild(bar);
            });
            group.append(label, bars);
            chart.appendChild(group);
        });
    }

    async function loadFinancialDashboard() {
        const [dashboard, recent] = await Promise.all([
            financialRequest("/api/financial/dashboard"),
            financialRequest("/api/financial/transactions")
        ]);
        document.getElementById("financialTotalOfferings").textContent =
            formatFinancialAmount(dashboard.totals.offering);
        document.getElementById("financialTotalTithes").textContent =
            formatFinancialAmount(dashboard.totals.tithe);
        document.getElementById("financialTotalIncome").textContent =
            formatFinancialAmount(dashboard.totals.income);
        document.getElementById("financialTotalExpenses").textContent =
            formatFinancialAmount(dashboard.totals.expense);
        renderFinancialChart(dashboard.monthly);
        renderFinancialTransactions(
            document.getElementById("financialRecentTransactions"),
            recent.transactions.slice(0, 6),
            { showActions: false }
        );
    }

    async function refreshFinancialData() {
        await loadFinancialDashboard();
        await Promise.all([
            loadFinancialHistory("offering", "financialOfferingHistory"),
            loadFinancialHistory("tithe", "financialTitheHistory", {
                showContributor: true,
                from: document.getElementById("financialTitheFrom").value,
                to: document.getElementById("financialTitheTo").value
            }),
            loadFinancialHistory("donation", "financialDonationHistory"),
            loadFinancialHistory("expense", "financialExpenseHistory"),
            loadFinancialHistory(null, "financialAllTransactions", {
                includeVoided: true
            }),
            loadFinancialActivity()
        ]);
    }

    const financialHistoryViews = {
        offerings: () =>
            loadFinancialHistory("offering", "financialOfferingHistory"),
        tithes: () => loadFinancialHistory(
            "tithe",
            "financialTitheHistory",
            {
                showContributor: true,
                from: document.getElementById("financialTitheFrom").value,
                to: document.getElementById("financialTitheTo").value
            }
        ),
        donations: () =>
            loadFinancialHistory("donation", "financialDonationHistory"),
        expenses: () =>
            loadFinancialHistory("expense", "financialExpenseHistory"),
        transactions: () =>
            loadFinancialHistory(null, "financialAllTransactions", {
                includeVoided: true
            }),
        settings: loadFinancialActivity
    };

    function selectFinancialView(viewName) {
        panels.forEach(panel => {
            panel.hidden = panel.dataset.financialPanel !== viewName;
        });
        navButtons.forEach(button => {
            const active = button.dataset.financialView === viewName;
            button.classList.toggle("active", active);
            if (active) button.setAttribute("aria-current", "page");
            else button.removeAttribute("aria-current");
        });
        heading.textContent = financialViewTitles[viewName] || "Financial Portal";
        showFinancialMessage("");
        if (viewName === "dashboard") {
            loadFinancialDashboard().catch(error =>
                showFinancialMessage(error.message, true)
            );
        } else if (financialHistoryViews[viewName]) {
            Promise.resolve(financialHistoryViews[viewName]()).catch(error =>
                showFinancialMessage(error.message, true)
            );
        }
    }

    navButtons.forEach(button => {
        button.addEventListener("click", () => {
            selectFinancialView(button.dataset.financialView);
        });
    });

    function localDateValue() {
        const today = new Date();
        const year = today.getFullYear();
        const month = String(today.getMonth() + 1).padStart(2, "0");
        const day = String(today.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }

    [
        "financialOfferingForm",
        "financialTitheForm",
        "financialDonationForm",
        "financialExpenseForm"
    ].forEach(formId => {
        const form = document.getElementById(formId);
        form.elements.transactionDate.value = localDateValue();
        form.addEventListener("invalid", () => {
            showFinancialMessage(
                "Complete all required fields before recording this transaction.",
                true
            );
        }, true);
        form.addEventListener("submit", async event => {
            event.preventDefault();
            if (!form.reportValidity()) {
                showFinancialMessage(
                    "Complete all required fields before recording this transaction.",
                    true
                );
                return;
            }

            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                const fields = Object.fromEntries(new FormData(form).entries());
                fields.type = {
                    financialOfferingForm: "offering",
                    financialTitheForm: "tithe",
                    financialDonationForm: "donation",
                    financialExpenseForm: "expense"
                }[formId];
                const result = await financialRequest(
                    "/api/financial/transactions",
                    {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(fields)
                    }
                );
                form.reset();
                form.elements.transactionDate.value = localDateValue();
                showFinancialMessage(result.message);
                try {
                    await refreshFinancialData();
                } catch (refreshError) {
                    console.error(
                        "Financial transaction was saved, but the portal refresh failed:",
                        refreshError
                    );
                    showFinancialMessage(
                        `${result.message} The totals could not refresh; reload the portal to view the saved transaction.`
                    );
                }
            } catch (error) {
                showFinancialMessage(
                    error.message || "Unable to record transaction.",
                    true
                );
            } finally {
                button.disabled = false;
            }
        });
    });

    document.getElementById("financialTitheFilter")
        .addEventListener("click", () => {
            loadFinancialHistory("tithe", "financialTitheHistory", {
                showContributor: true,
                from: document.getElementById("financialTitheFrom").value,
                to: document.getElementById("financialTitheTo").value
            }).catch(error => showFinancialMessage(error.message, true));
        });

    const reportForm = document.getElementById("financialReportForm");
    reportForm.elements.date.value = localDateValue();
    reportForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!reportForm.reportValidity()) return;
        const params = new URLSearchParams(new FormData(reportForm));
        const output = document.getElementById("financialReportOutput");
        output.textContent = "Generating report...";
        try {
            const result = await financialRequest(
                `/api/financial/reports?${params.toString()}`
            );
            output.replaceChildren();
            const dateRange = document.createElement("p");
            dateRange.className = "financial-muted";
            dateRange.textContent =
                `${result.period[0].toUpperCase()}${result.period.slice(1)} report · ${result.from} to ${result.to}`;
            output.appendChild(dateRange);

            const summary = document.createElement("div");
            summary.className = "financial-report-totals";
            [
                ["Income", result.totals.income],
                ["Expenses", result.totals.expense],
                ["Net", result.totals.income - result.totals.expense]
            ].forEach(([label, amount]) => {
                const item = document.createElement("p");
                const title = document.createElement("span");
                title.textContent = label;
                const value = document.createElement("strong");
                value.textContent = formatFinancialAmount(amount);
                item.append(title, value);
                summary.appendChild(item);
            });
            output.appendChild(summary);
            const rows = result.transactions.map(transaction => [
                formatFinancialDate(transaction.transaction_date),
                formatFinancialType(transaction.type),
                formatFinancialAmount(transaction.amount_kobo),
                transaction.service || transaction.category || "—",
                transaction.description || "—"
            ]);
            output.appendChild(createFinancialTable(
                ["Date", "Type", "Amount", "Service / category", "Description"],
                rows,
                "No transactions for this report period."
            ));
        } catch (error) {
            output.textContent = error.message || "Unable to generate report.";
        }
    });

    document.getElementById("financialPrintReport")
        .addEventListener("click", () => window.print());

    document.getElementById("financialCancelEdit")
        .addEventListener("click", () => {
            document.getElementById("financialEditDialog").close();
        });

    document.getElementById("financialEditForm")
        .addEventListener("submit", async event => {
            event.preventDefault();
            const form = event.currentTarget;
            if (!form.reportValidity()) return;
            const submitButton = form.querySelector('button[type="submit"]');
            submitButton.disabled = true;
            try {
                const fields = Object.fromEntries(new FormData(form).entries());
                const result = await financialRequest(
                    `/api/financial/transactions/${encodeURIComponent(form.dataset.transactionId)}/correct`,
                    {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(fields)
                    }
                );
                document.getElementById("financialEditDialog").close();
                showFinancialMessage(result.message);
                await refreshFinancialData();
            } catch (error) {
                showFinancialMessage(
                    error.message || "Unable to save transaction changes.",
                    true
                );
            } finally {
                submitButton.disabled = false;
            }
        });

    async function loadFinancialActivity() {
        const container =
            document.getElementById("financialActivityHistory");
        if (!container) return;
        container.textContent = "Loading activity...";
        try {
            const result = await financialRequest("/api/financial/activity");
            const rows = result.activity.map(entry => {
                let details = entry.details;
                try {
                    const parsed = JSON.parse(entry.details);
                    details = parsed.reason
                        ? `Reason: ${parsed.reason}`
                        : [
                            parsed.type && formatFinancialType(parsed.type),
                            parsed.amountKobo !== undefined &&
                                formatFinancialAmount(parsed.amountKobo),
                            parsed.transactionDate
                        ].filter(Boolean).join(" · ");
                } catch {
                    details = entry.details;
                }
                return [
                    new Date(`${entry.occurred_at.replace(" ", "T")}Z`)
                        .toLocaleString(),
                    entry.actor,
                    entry.action.replaceAll("_", " "),
                    entry.transaction_id || "—",
                    details || "—"
                ];
            });
            container.replaceChildren(createFinancialTable(
                ["Time", "Admin", "Action", "Transaction", "Details"],
                rows,
                "No financial activity has been recorded."
            ));
        } catch (error) {
            container.textContent = error.message || "Unable to load activity history.";
        }
    }

    document.getElementById("financialDownloadBackup")
        .addEventListener("click", async event => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
                const response = await fetch("/api/financial/backup");
                if (response.status === 401) {
                    window.location.replace("/financial-admin-login-portal.html");
                    return;
                }
                if (!response.ok) {
                    const result = await response.json();
                    throw new Error(result.message || "Unable to download backup.");
                }
                const backup = await response.blob();
                const link = document.createElement("a");
                link.href = URL.createObjectURL(backup);
                link.download =
                    `ksgc-financial-backup-${localDateValue()}.sqlite`;
                document.body.appendChild(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
                showFinancialMessage("Financial backup downloaded.");
                await loadFinancialActivity();
            } catch (error) {
                showFinancialMessage(
                    error.message || "Unable to download backup.",
                    true
                );
            } finally {
                button.disabled = false;
            }
        });

    document.getElementById("financialAdminLogout")
        .addEventListener("click", async () => {
            try {
                const response = await fetch(
                    "/api/financial/logout",
                    { method: "POST" }
                );
                if (!response.ok) {
                    throw new Error("Unable to end the financial admin session.");
                }
                window.location.replace("/financial-admin-login-portal.html");
            } catch (error) {
                showFinancialMessage(
                    error.message || "Unable to sign out.",
                    true
                );
            }
        });

    async function initializeFinancialPortal() {
        try {
            const session = await financialRequest("/api/financial/session");
            document.getElementById("financialAdminIdentity").textContent =
                `Signed in as ${session.adminName}`;
            resetFinancialIdleTimer();
            await loadFinancialDashboard();
        } catch (error) {
            showFinancialMessage(error.message, true);
        }
    }

    initializeFinancialPortal();
}
