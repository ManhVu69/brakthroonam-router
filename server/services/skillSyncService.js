const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const CORE_SKILL_IDS = ['todo', 'fix', 'planning', 'ask'];
const RESERVED_SKILL_IDS = new Set(['.system', '_shared', 'common', '.disabled', '.git', 'node_modules']);

function getHomeDir() {
  return process.env.AI_ROUTER_HOME_DIR || os.homedir();
}

function getTargetPaths() {
  const home = getHomeDir();
  return {
    antigravity: path.join(home, '.gemini', 'config', 'skills'),
    codex: path.join(home, '.codex', 'skills'),
    claude: path.join(home, '.claude', 'skills')
  };
}

function getAgentRolesPath() {
  return path.join(getHomeDir(), '.gemini', 'antigravity', 'combos.json');
}

function getDisabledSkillsDir() {
  return path.join(getHomeDir(), '.gemini', 'ai-router', 'disabled-skills');
}

function getRegistryPath() {
  return path.join(getHomeDir(), '.gemini', 'ai-router', 'skills-registry.json');
}

function getAgentTargetsMeta() {
  const home = getHomeDir();
  const paths = getTargetPaths();
  return {
    antigravity: {
      id: 'antigravity',
      name: 'Google Antigravity / Gemini',
      shortName: 'Antigravity',
      description: 'Đồng bộ Global Skills vào thư mục cấu hình chuẩn ~/.gemini/config/skills/',
      path: paths.antigravity,
      displayPath: '~/.gemini/config/skills/',
      icon: 'antigravity',
      checkDirs: [
        path.join(home, '.gemini'),
        path.join(home, '.antigravity')
      ]
    },
    codex: {
      id: 'codex',
      name: 'OpenAI Codex / ChatGPT',
      shortName: 'ChatGPT / Codex',
      description: 'Đồng bộ Global Skills vào ~/.codex/skills/ và cập nhật ~/.codex/AGENTS_RULES.md',
      path: paths.codex,
      displayPath: '~/.codex/skills/',
      icon: 'codex',
      checkDirs: [
        path.join(home, '.codex'),
        path.join(home, '.openai')
      ]
    },
    claude: {
      id: 'claude',
      name: 'Anthropic Claude Code',
      shortName: 'Claude Code',
      description: 'Đồng bộ Global Skills vào ~/.claude/skills/',
      path: paths.claude,
      displayPath: '~/.claude/skills/',
      icon: 'claude',
      checkDirs: [
        path.join(home, '.claude')
      ]
    }
  };
}

// Backward-compatible static constants
const TARGET_PATHS = getTargetPaths();
const GLOBAL_SKILLS_DIR = TARGET_PATHS.antigravity;
const AGENT_ROLES_PATH = getAgentRolesPath();
const AGENT_TARGETS_META = getAgentTargetsMeta();

function getDefaultRolesAndPolicy() {
  return {
    planner: {
      id: 'planner',
      name: 'Architect Planner (Lên Kế Hoạch & Phân Tích)',
      primaryModel: 'gemini-4-hydrogen-high',
      fallbackChain: ['gemini-3-flash', 'gemini-4-hydrogen-medium'],
      description: 'Phân tích yêu cầu, bóc tách luồng dữ liệu, lập task list kiến trúc và phân tích Tư Duy Ngược'
    },
    coder: {
      id: 'coder',
      name: 'Lead Coder (Sinh Mã Nguồn)',
      primaryModel: 'gemini-4-hydrogen-high',
      fallbackChain: ['gemini-3-flash', 'gemini-4-hydrogen-medium'],
      description: 'Sinh mã nguồn tuân thủ Feature-Sliced / 5-Layer và design system'
    },
    tester: {
      id: 'tester',
      name: 'Automated Tester (Kiểm Thử)',
      primaryModel: 'gemini-3-flash',
      fallbackChain: ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium'],
      description: 'Chạy kiểm thử tự động, linter và sửa lỗi biên dịch phát sinh'
    },
    review_functional: {
      id: 'review_functional',
      name: 'Reviewer 1 — Chức Năng & Nghiệp Vụ',
      primaryModel: 'gemini-4-hydrogen-high',
      fallbackChain: ['gemini-3-flash'],
      description: 'Đối chiếu mã nguồn với yêu cầu bài toán: chức năng đã đạt mục tiêu chưa'
    },
    review_architecture: {
      id: 'review_architecture',
      name: 'Reviewer 2 — Kiến Trúc & Clean Code',
      primaryModel: 'gemini-4-hydrogen-high',
      fallbackChain: ['gemini-3-flash'],
      description: 'Kiểm tra phân lập tầng kiến trúc, Cognitive Complexity <= 30'
    },
    review_security: {
      id: 'review_security',
      name: 'Reviewer 3 — Bảo Mật OWASP & SonarLint',
      primaryModel: 'gemini-4-hydrogen-high',
      fallbackChain: ['gemini-4-hydrogen-medium'],
      description: 'Thẩm định lỗ hổng bảo mật: SQL Injection, IDOR, rò rỉ token, sanitize input'
    },
    ask: {
      id: 'ask',
      name: 'Principal Advisor (Cố Vấn Kỹ Thuật Trưởng & Multi-Persona)',
      primaryModel: 'gemini-4-hydrogen-high',
      fallbackChain: ['o3-mini', 'gpt-4o', 'gemini-3-flash', 'gemini-2.5-pro'],
      description: 'Tư vấn kỹ thuật chuyên sâu, tranh luận 4 góc nhìn chuyên gia (Systems, Strategy, Scalability, Risk), Read-only'
    },
    pipelinePolicy: {
      requirePlanApproval: true,
      autoFixLoop: true,
      maxLoopRetries: 3,
      circuitBreakerOn4th: true,
      circuitBreakerAction: 'stop_and_report_rca',
      reviewersCount: 3,
      askMultiPersona: true,
      planningAutoSave: true,
      planningModel: 'gemini-4-hydrogen-high',
      askModel: 'gemini-4-hydrogen-high'
    }
  };
}

function normalizeRolesConfig(rolesInput = {}) {
  const defaults = getDefaultRolesAndPolicy();
  const input = rolesInput && typeof rolesInput === 'object' ? rolesInput : {};
  const roleKeys = ['planner', 'coder', 'tester', 'review_functional', 'review_architecture', 'review_security', 'ask'];
  const normalized = {
    ...defaults,
    ...input
  };

  for (const key of roleKeys) {
    const mergedRole = {
      ...defaults[key],
      ...(input[key] || {})
    };
    const primary = mergedRole.primaryModel || defaults[key].primaryModel;
    const rawChain = Array.isArray(mergedRole.fallbackChain) ? mergedRole.fallbackChain : [];
    const seen = new Set([primary]);
    const dedupedChain = [];
    for (const m of rawChain) {
      if (m && !seen.has(m)) {
        seen.add(m);
        dedupedChain.push(m);
      }
    }
    normalized[key] = {
      ...mergedRole,
      primaryModel: primary,
      fallbackChain: dedupedChain
    };
  }

  normalized.pipelinePolicy = {
    ...defaults.pipelinePolicy,
    ...(input.pipelinePolicy || {}),
    planningModel: normalized.planner.primaryModel,
    askModel: normalized.ask.primaryModel
  };

  return normalized;
}

function loadRoles() {
  try {
    const rolesPath = getAgentRolesPath();
    if (fs.existsSync(rolesPath)) {
      const data = JSON.parse(fs.readFileSync(rolesPath, 'utf8'));
      return normalizeRolesConfig(data);
    }
  } catch (err) {}
  return getDefaultRolesAndPolicy();
}

function generateSkillsTemplates(rolesInput = null) {
  const roles = rolesInput || loadRoles();
  const policy = roles.pipelinePolicy || {};
  const maxRetries = policy.maxLoopRetries || 3;
  const plannerModel = roles.planner?.primaryModel || 'gemini-4-hydrogen-high';
  const coderModel = roles.coder?.primaryModel || 'gemini-4-hydrogen-high';
  const testerModel = roles.tester?.primaryModel || 'gemini-3-flash';
  const planningModel = roles.planner?.primaryModel || policy.planningModel || plannerModel;
  const askModel = roles.ask?.primaryModel || policy.askModel || plannerModel;

  const todoContent = `---
name: todo
description: "Quy trình phát triển tính năng / sửa lỗi tuần hoàn khép kín do Brakthroonam Router điều phối (Lập Kế Hoạch -> Chờ Xác Nhận Duyệt -> Vòng lặp [Code -> Test -> Review] lặp tối đa ${maxRetries} lần -> Chốt ngắt mạch lần thứ ${maxRetries + 1} báo cáo RCA). Kích hoạt khi người dùng gõ /todo hoặc #todo."
user-invocable: true
---

# Todo Pipeline Workflow (Orchestrated by Brakthroonam Router)

Quy trình phát triển tính năng hoặc sửa lỗi chuẩn hóa được điều phối tập trung từ Brakthroonam Router:

## 1. Pha 1 — Lập Kế Hoạch & Trình Bày Chi Tiết (Planning & Full Plan Presentation)
- Kế thừa mô hình Architect Planner được cấu hình trong Brakthroonam Router: \`${plannerModel}\`.
- Phân tích yêu cầu, bóc tách luồng dữ liệu, lập task list kiến trúc và phân tích **Tư Duy Ngược (Devil's Advocate & Pre-Mortem)** (3 câu hỏi: Giả định sai, Kịch bản sập production, Giải pháp tối giản KISS/YAGNI).
- **QUY ĐỊNH BẮT BUỘC VỀ TÍNH MINH BẠCH KẾ HOẠCH (PLAN TRANSPARENCY MANDATE):**
  + **BẮT BUỘC IN TOÀN BỘ BẢN KẾ HOẠCH CHI TIẾT** ra phản hồi văn bản (Markdown) cho người dùng trước khi yêu cầu duyệt.
  + Bản kế hoạch chi tiết bắt buộc gồm 5 mục chuẩn hóa:
    1. **Mục Tiêu & Ranh Giới (Scope):** In-scope (những việc cụ thể sẽ làm) và Out-of-scope (những việc không làm để tránh lan man).
    2. **Danh Mục Tệp Tin & Vị Trí Sửa Đổi Cụ Thể (File Breakdown):** Liệt kê rõ đường dẫn file kèm chi tiết sửa hàm nào, đổi text gì, thêm logic nào.
    3. **Thiết Kế Luồng Xử Lý & Kiến Trúc (Architecture & Data Flow):** Mô tả luồng dữ liệu trước và sau khi thay đổi.
    4. **Góc Phản Biện Tư Duy Ngược (Devil's Advocate):** Phân tích giả định sai, kịch bản lỗi phát sinh và phương án tối giản KISS/YAGNI.
    5. **Kịch Bản Kiểm Thử & Tiêu Chí Nghiệm Thu (Verification Matrix):** Lệnh kiểm thử tự động, build suite và tiêu chí xác nhận hoàn tất.
  + **TUYỆT ĐỐI CẤM:** Không được chỉ gọi mỗi công cụ \`ask_question\` với popup trắc nghiệm 1 2 3 cụt lủn mà không trình bày kế hoạch chi tiết! Người dùng phải nắm rõ phương án kỹ thuật thì mới có cơ sở để duyệt.

## 2. Pha 2 — Cổng Duyệt Thông Minh (Adaptive Approval Gate)
- **Cơ chế phân loại rủi ro tác vụ:**
  + **Rủi Ro Cao (High Risk):** Tác động Database Schema, Auth/Bảo mật, Payment, API Schema, Routing Gateway core, xóa/di chuyển file cấu trúc $\\rightarrow$ Sau khi xuất bản Kế Hoạch Chi Tiết ở Pha 1, **BẮT BUỘC DỪNG LẠI** và gọi công cụ \`ask_question\` để người dùng xác nhận duyệt kế hoạch trước khi code. Trong câu hỏi, tóm tắt rõ phương án cốt lõi (2-3 dòng) dẫn chiếu tới kế hoạch chi tiết phía trên; các lựa chọn options phải có ý nghĩa hành động rõ ràng. Tuyệt đối KHÔNG tự ý nhảy cóc sang viết code khi chưa nhận được xác nhận từ người dùng.
  + **Rủi Ro Thấp (Low Risk / Auto-Approve):** Tinh chỉnh giao diện (UI/CSS/Styling), bố cục hiển thị, icons, responsive, văn bản/nhãn text, tài liệu docs/comments mà không đụng chạm đến contracts dữ liệu $\\rightarrow$ Vẫn bắt buộc xuất bản Kế Hoạch Chi Tiết ở Pha 1 để người dùng theo dõi, sau đó **Tự Động Thông Qua (Auto-Approved)** chuyển sang Pha 3 (Lead Coder) nhằm triệt tiêu tối đa ma sát cho người dùng.
  + **Tùy chọn can thiệp:** Dù ở mức rủi ro nào, nếu người dùng muốn sửa đổi phương án thì Brakthroonam Router luôn hỗ trợ gọi \`/planning\` để tái thiết kế mà không phá vỡ codebase.

## 3. Pha 3 — Vòng Tuần Hoàn Khép Kín: Code -> Test -> Review (Lặp Tối Đa ${maxRetries} Lần)
Khởi tạo biến đếm chu trình: \`vòng_lặp = 1\` (chạy từ 1 đến ${maxRetries}):
1. **Code:** Triển khai mã nguồn tuân thủ kiến trúc dự án với mô hình Lead Coder: \`${coderModel}\`.
2. **Test:** Chạy kiểm thử tự động (linter, compiler, unit test) với mô hình Automated Tester: \`${testerModel}\`.
   - Nếu test PASS: Chuyển sang khâu Review.
   - Nếu test FAIL: Ghi nhận bug và chuyển sang bước kiểm tra rẽ nhánh bên dưới.
3. **Review:** Thẩm định song song với 3 Reviewers (Functional/UX, Architecture, Security & SonarLint).
   - Nếu Reviewer PASS: Đủ điều kiện hoàn tất tác vụ.
   - Nếu Reviewer phát hiện bug / reject: Ghi nhận bug và chuyển sang bước kiểm tra rẽ nhánh bên dưới.
4. **Điều Kiện Rẽ Nhánh & Giới Hạn Lặp:**
   - Khi phát hiện bug ở Test hoặc Review:
     + **Nếu \`vòng_lặp < ${maxRetries}\`:** Tăng \`vòng_lặp = vòng_lặp + 1\`. Tự động quay lại khâu **Code** để sửa lỗi và chạy lại Test/Review.
     + **Nếu đến lần thứ ${maxRetries + 1} (Sau ${maxRetries} lần sửa vẫn còn bug):** **BẮT BUỘC DỪNG TOÀN BỘ PIPELINE NGAY LẬP TỨC (CIRCUIT BREAKER)**. Tuyệt đối không lặp tiếp gây tốn token vô ích.

## 4. Pha 4 — Cơ Chế Ngắt Mạch Lần Thứ ${maxRetries + 1} (Root Cause Analysis & Giải Pháp)
Khi dừng lại do Circuit Breaker ở lần thứ ${maxRetries + 1}, Agent phải ngồi lại phân tích và xuất báo cáo 3 phần cho người dùng:
1. **Mô tả chi tiết bug:** Lỗi cụ thể là gì, file/dòng nào bị ảnh hưởng, stack trace / log lỗi.
2. **Nguyên nhân gốc rễ (Root Cause Analysis - RCA):** Phân tích rõ tại sao qua ${maxRetries} lần sửa vẫn không thể fix được (xung đột kiến trúc, lỗi thư viện bên ngoài, hạn chế API hay logic mâu thuẫn...).
3. **Bảng ma trận giải pháp:** Đưa ra 2–3 phương án xử lý khả thi (Option 1, 2, 3) kèm ưu/nhược điểm và rủi ro để người dùng cùng ngồi lại quyết định.
`;

  const fixContent = `---
name: fix
description: "Quy trình sửa lỗi / khắc phục bug theo vết do Brakthroonam Router điều phối (Bỏ qua khâu lên plan mới, đi thẳng vào vòng lặp Code -> Test -> Review dựa trên nguyên nhân/kế hoạch đã có trước đó, lặp tối đa ${maxRetries} lần -> Chốt ngắt mạch lần thứ ${maxRetries + 1} báo cáo RCA). Kích hoạt khi người dùng gõ /fix hoặc #fix."
user-invocable: true
---

# Fix Workflow — Targeted Bug Fix & Verification Loop (Orchestrated by Brakthroonam Router)

Quy trình sửa lỗi nhanh chuyên sâu khi **ĐÃ CÓ SẴN** phân tích nguyên nhân (Root Cause Analysis), log lỗi, hoặc kế hoạch khắc phục từ trước:

## 1. Điều Kiện Tiên Quyết (Pre-Conditions)
- Lệnh \`/fix\` hoặc \`#fix\` **bỏ qua bước lập kế hoạch từ đầu** và **bỏ qua cổng duyệt kế hoạch** để tập trung sửa lỗi tức thì.
- **Yêu cầu đầu vào:** Người dùng hoặc phiên làm việc trước đó phải cung cấp ngữ cảnh lỗi (thông điệp lỗi, log console, stack trace, hoặc kết quả phân tích từ \`/ask\`).

## 2. Vòng Tuần Hoàn Sửa Lỗi: Code -> Test -> Review (Lặp Tối Đa ${maxRetries} Lần)
Khởi tạo biến đếm chu trình: \`vòng_lặp = 1\` (chạy từ 1 đến ${maxRetries}):

1. **Code (Sửa Lỗi Đúng Trọng Tâm):**
   - Sử dụng mô hình Lead Coder: \`${coderModel}\`.
   - Chỉ sửa đổi chính xác các vị trí phát sinh bug theo nguyên nhân đã xác định, không lan man sang các tính năng khác làm tăng rủi ro regression.
2. **Test (Kiểm Thử Khắc Phục):**
   - Chạy lệnh test/build dự án (\`npm run lint && npm run build\` hoặc \`mvnw.cmd test\`) với mô hình Automated Tester: \`${testerModel}\`.
   - Nếu test FAIL: Ghi nhận lỗi và quay lại khâu Code.
3. **Review (Thẩm Định Mã Nguồn Sửa Đổi):**
   - Reviewer thẩm định tập trung: Mã sửa đổi có khắc phục triệt để nguyên nhân gốc rễ không? Có làm phát sinh bug mới ở các luồng liên quan không?
   - Nếu Reviewer PASS: Đủ điều kiện hoàn tất tác vụ.
   - Nếu Reviewer phát hiện bug còn tồn đọng: Ghi nhận lỗi và chuyển sang kiểm tra rẽ nhánh bên dưới.

## 3. Điều Kiện Rẽ Nhánh & Ngắt Mạch Lần Thứ ${maxRetries + 1} (Circuit Breaker)
- Nếu phát hiện bug trong quá trình sửa:
  + **Nếu \`vòng_lặp < ${maxRetries}\`:** Tăng \`vòng_lặp = vòng_lặp + 1\`. Tự động quay lại khâu **Code** để chỉnh sửa tiếp và chạy lại Test/Review.
  + **Nếu đến lần thứ ${maxRetries + 1} (Sau ${maxRetries} lần thử sửa vẫn thất bại):** **BẮT BUỘC DỪNG TOÀN BỘ TIẾN TRÌNH NGAY LẬP TỨC**. Tuyệt đối cấm lặp tiếp ngầm làm phá vỡ codebase.

## 4. Báo Cáo Giải Trình Khi Ngắt Mạch Lần Thứ ${maxRetries + 1}
Agent dừng lại, không sửa tiếp, và xuất báo cáo 3 phần:
1. **Hiện trạng lỗi còn lại:** Chi tiết hành vi sai khác hoặc stack trace.
2. **Phân tích vì sao 3 lần sửa vẫn thất bại (RCA):** Chỉ ra nguyên nhân sâu xa (giả định sai, bug trong core framework, xung đột phiên bản package...).
3. **Đề xuất 2–3 phương án:** Đổi cách tiếp cận, thay thế thư viện, hoặc rollback để cùng người dùng thống nhất giải pháp.
`;

  const planningContent = `---
name: planning
description: "Quy trình thiết kế kiến trúc và lập kế hoạch chuyên sâu do Brakthroonam Router điều phối (Chỉ gọi model Architect Planner, bóc tách luồng dữ liệu, phân tích Tư Duy Ngược Devil's Advocate, và dừng lại lưu Plan, KHÔNG viết code). Kích hoạt khi người dùng gõ /planning hoặc #planning."
user-invocable: true
---

# Planning Workflow — Deep Architecture & Task Breakdown (Orchestrated by Brakthroonam Router)

Quy trình thuần túy nghiên cứu, bóc tách và thiết lập kế hoạch hành động chi tiết trước khi tiến hành viết code:

## 1. Mô Hình Điều Phối (Model Assignment)
- Kế thừa trực tiếp mô hình chuyên gia suy luận sâu được cấu hình tại Brakthroonam Router: \`${planningModel}\` (Virtual Combo: \`combo-plan\`).
- Ưu tiên năng lực phân tích logic, bao quát toàn cục hệ thống và tìm kiếm điểm mù kiến trúc.

## 2. Cấu Trúc Bản Kế Hoạch Chuẩn Hóa
Bản kế hoạch do \`/planning\` sinh ra bắt buộc bao gồm:
1. **Mục Tiêu & Tiêu Chí Nghiệm Thu (Acceptance Criteria):** Ranh giới In-scope (làm gì) và Out-of-scope (dứt khoát không làm gì).
2. **Thiết Kế Phân Tầng Kiến Trúc:**
   - Với Frontend: Phân bổ các tầng FSA (\`app/\`, \`core/\`, \`shared/\`, \`features/<slice>/\`).
   - Với Backend: Phân bổ 5 tầng (\`Controller\`, \`Service\`, \`Processor\`, \`Repository\`, \`Entity/DTO\`).
3. **Danh Mục Tệp Tin Dự Kiến:** File nào tạo mới, file nào chỉnh sửa, vai trò cụ thể của từng file.
4. **🧠 Góc Phản Biện Ngược (Devil's Advocate & Pre-Mortem) — Bắt Buộc:**
   - *Giả định nào có thể sai?* (Về dữ liệu rỗng, concurrency, network timeout...).
   - *Nếu hệ thống sập trên production thì nguyên nhân là gì?* (Memory leak, deadlock, N+1 query, vỡ layout responsive...).
   - *Có giải pháp nào tối giản hơn (KISS / YAGNI) không?*
5. **Kịch Bản Kiểm Thử & Kiểm Soát Rủi Ro:** Các ca kiểm thử tự động cần chạy để xác nhận tính năng hoàn tất.

## 3. Ràng Buộc Bất Biến (Non-Negotiable Constraints)
- **CHỈ LẬP KẾ HOẠCH, TUYỆT ĐỐI KHÔNG VIẾT CODE:** Sau khi hoàn thiện bản kế hoạch, Agent dừng lại, lưu trữ kế hoạch dưới dạng file Artifact hoặc tài liệu markdown trong thư mục \`plans/\` hoặc \`docs/\`.
- Để tiến hành viết code theo kế hoạch này, người dùng sẽ kích hoạt lệnh \`/todo\` (để chạy có duyệt) hoặc \`/fix\` (để sửa theo plan).
`;

  const askContent = `---
name: ask
description: "Tư vấn kỹ thuật và kiến trúc đa chiều do Brakthroonam Router điều phối (Phân tích bối cảnh, tranh luận qua 4 chuyên gia: Systems Designer, Technology Strategist, Scalability Consultant, Risk Analyst, tuyệt đối không sửa code). Kích hoạt khi người dùng gõ /ask hoặc #ask."
user-invocable: true
---

# Technical Consultation — Multi-Perspective Architectural Analysis (Orchestrated by Brakthroonam Router)

Tư vấn chiến lược công nghệ và kiến trúc hệ thống chuyên sâu, tuân thủ bộ ba nguyên tắc **YAGNI**, **KISS**, và **DRY**:

## 1. Mô Hình Điều Phối (Model Routing)
- Kế thừa mô hình suy luận logic cao nhất được chỉ định trong Brakthroonam Router: \`${askModel}\` (Virtual Combo: \`combo-ask\`).
- Áp dụng kỹ thuật **Internal Mixture-of-Personas Prompting**: Mô hình nhập vai 4 chuyên gia kiến trúc hàng đầu để tranh luận và đưa ra kết luận mạch lạc trong cùng một luồng suy luận.

## 2. Bốn Vai Trò Chuyên Gia Phản Biện (4 Core Personas)
1. **Systems Designer (Kiến Trúc Sư Hệ Thống):** Đánh giá ranh giới mô-đun, interfaces, phân lập tầng, luồng dữ liệu (Data Flow) và tính toàn vẹn của hệ thống.
2. **Technology Strategist (Chiến Lược Gia Công Nghệ):** Đánh giá việc lựa chọn framework, thư viện, mô hình dữ liệu và các tiêu chuẩn tốt nhất trong ngành (Industry Best Practices).
3. **Scalability Consultant (Chuyên Gia Mở Rộng & Hiệu Năng):** Đánh giá hiệu năng chịu tải, quản lý tài nguyên, bộ nhớ đệm (Caching), concurrency và khả năng mở rộng khi lượng truy cập tăng đột biến.
4. **Risk Analyst (Chuyên Gia Phân Tích Rủi Ro & Bảo Mật):** Tìm kiếm các điểm yếu bảo mật (OWASP), bẫy kỹ thuật (Technical Debt), các giả định ngầm sai lầm và kịch bản thảm họa có thể xảy ra.

## 3. Định Dạng Đầu Ra Bắt Buộc (Structured Output Format)
Mọi phản hồi từ \`/ask\` phải ngắn gọn, sắc bén, thẳng thắn và gồm 5 phần:
1. **Architecture Analysis:** Tóm tắt bản chất bài toán và thách thức cốt lõi.
2. **Design Recommendations:** Các phương án kiến trúc đề xuất kèm lý do lựa chọn.
3. **Technology Guidance:** So sánh ưu/nhược điểm các công nghệ hoặc cách tiếp cận khả thi.
4. **Implementation Strategy:** Lộ trình triển khai từng bước và các mốc kiểm chứng.
5. **Next Actions:** Hành động cụ thể tiếp theo người dùng nên thực hiện.

## 4. Ràng Buộc Tuyệt Đối
- **CHẾ ĐỘ READ-ONLY:** Lệnh \`/ask\` chỉ dành cho phân tích, nghiên cứu và tư vấn; **TUYỆT ĐỐI CẤM SỬA ĐỔI HOẶC TẠO MỚI MÃ NGUỒN**.
`;

  return {
    todo: todoContent,
    fix: fixContent,
    planning: planningContent,
    ask: askContent
  };
}

function createSkillError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function assertValidSkillId(skillId) {
  const clean = String(skillId || '').trim();
  if (!clean || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(clean) || RESERVED_SKILL_IDS.has(clean)) {
    throw createSkillError(400, `Tên/ID skill không hợp lệ: "${skillId}"`);
  }
  return clean;
}

function resolveSkillDir(baseDir, skillId) {
  const cleanId = assertValidSkillId(skillId);
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleanId);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw createSkillError(400, 'Đường dẫn skill không hợp lệ');
  }
  return resolvedTarget;
}

function hashContent(content) {
  return crypto
    .createHash('sha256')
    .update(String(content || '').replace(/\r\n/g, '\n').trim())
    .digest('hex');
}

function stripYamlQuotes(val) {
  const s = String(val || '').trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1).replace(/\\"/g, '"');
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function parseSkillMarkdown(rawContent, fallbackId = '') {
  const normalized = String(rawContent || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let frontmatterBlock = '';
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---', 4);
    if (endIdx !== -1) {
      frontmatterBlock = normalized.slice(4, endIdx);
      const afterClose = normalized.slice(endIdx + 4);
      body = afterClose.replace(/^\n+/, '');
    }
  }

  let name = '';
  let description = '';
  let version = '';

  if (frontmatterBlock) {
    const lines = frontmatterBlock.split('\n');
    let inMetadata = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (/^metadata:\s*$/.test(line)) {
        inMetadata = true;
        continue;
      }
      if (/^[a-zA-Z0-9_-]+:/.test(line)) {
        inMetadata = false;
      }

      if (inMetadata) {
        const verMatch = line.match(/^\s{2,}version:\s*(.+)$/);
        if (verMatch && !version) {
          version = stripYamlQuotes(verMatch[1]);
        }
        continue;
      }

      const keyMatch = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (!keyMatch) continue;
      const key = keyMatch[1];
      const rawVal = keyMatch[2].trim();

      if (key === 'name' && rawVal) {
        name = stripYamlQuotes(rawVal);
      } else if (key === 'version' && rawVal) {
        version = stripYamlQuotes(rawVal);
      } else if (key === 'description') {
        if (rawVal === '>-' || rawVal === '>' || rawVal === '|-' || rawVal === '|') {
          const collected = [];
          let j = i + 1;
          while (j < lines.length && (/^\s+/.test(lines[j]) || lines[j].trim() === '')) {
            collected.push(lines[j].trim());
            j++;
          }
          description = collected.filter(Boolean).join(rawVal.startsWith('>') ? ' ' : '\n').trim();
          i = j - 1;
        } else {
          description = stripYamlQuotes(rawVal);
        }
      }
    }
  }

  if (!description) {
    const bodyLines = body.split('\n').map(l => l.trim());
    const firstPara = bodyLines.find(l => l && !l.startsWith('#') && !l.startsWith('---') && !l.startsWith('```'));
    if (firstPara) {
      description = firstPara.replace(/\*\*/g, '').slice(0, 240);
    }
  }

  return {
    name: name || fallbackId,
    description: description || '',
    version: version || '',
    frontmatter: frontmatterBlock,
    body,
    raw: normalized
  };
}

function buildSkillMarkdown({ id, name, description, version, body, rawContent }) {
  const cleanId = assertValidSkillId(id);
  const cleanName = String(name || cleanId).trim() || cleanId;
  const cleanDesc = String(description || '').trim();
  const cleanVer = String(version || '').trim();

  if (typeof rawContent === 'string' && rawContent.trim()) {
    const normalized = rawContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (normalized.startsWith('---\n')) {
      const endIdx = normalized.indexOf('\n---', 4);
      if (endIdx !== -1) {
        let fm = normalized.slice(4, endIdx);
        const restBody = normalized.slice(endIdx + 4).replace(/^\n*/, '');

        if (/^name:\s*.*$/m.test(fm)) {
          fm = fm.replace(/^name:\s*.*$/m, `name: ${cleanName}`);
        } else {
          fm = `name: ${cleanName}\n` + fm;
        }

        if (cleanDesc) {
          const descLine = `description: ${JSON.stringify(cleanDesc)}`;
          if (/^description:\s*(?:>-|>|\|-|\|)\s*\n(?:[ \t]+.*\n?|\s*\n?)*/m.test(fm)) {
            fm = fm.replace(/^description:\s*(?:>-|>|\|-|\|)\s*\n(?:[ \t]+.*\n?|\s*\n?)*/m, `${descLine}\n`);
          } else if (/^description:\s*.*$/m.test(fm)) {
            fm = fm.replace(/^description:\s*.*$/m, descLine);
          } else {
            fm = fm + `\n${descLine}`;
          }
        }

        if (cleanVer) {
          if (/^metadata:\s*\n(?:[ \t]+.*\n?)*/m.test(fm)) {
            if (/^[ \t]+version:\s*.*$/m.test(fm)) {
              fm = fm.replace(/^[ \t]+version:\s*.*$/m, `  version: ${JSON.stringify(cleanVer)}`);
            } else {
              fm = fm.replace(/^metadata:\s*$/m, `metadata:\n  version: ${JSON.stringify(cleanVer)}`);
            }
          } else if (/^version:\s*.*$/m.test(fm)) {
            fm = fm.replace(/^version:\s*.*$/m, `version: ${JSON.stringify(cleanVer)}`);
          } else {
            fm = fm + `\nmetadata:\n  version: ${JSON.stringify(cleanVer)}`;
          }
        }

        const effectiveBody = typeof body === 'string' ? body.replace(/\r\n/g, '\n').trimStart() : restBody;
        return `---\n${fm.trim()}\n---\n\n${effectiveBody}`;
      }
    }
    return `---\nname: ${cleanName}\ndescription: ${JSON.stringify(cleanDesc)}\nuser-invocable: true\n${cleanVer ? `metadata:\n  version: ${JSON.stringify(cleanVer)}\n` : ''}---\n\n${normalized.trimStart()}`;
  }

  const cleanBody = String(body || `# ${cleanName}\n\n${cleanDesc || 'Custom global skill.'}\n`).replace(/\r\n/g, '\n').trimStart();
  const verBlock = cleanVer ? `metadata:\n  version: ${JSON.stringify(cleanVer)}\n` : '';
  return `---\nname: ${cleanName}\ndescription: ${JSON.stringify(cleanDesc)}\nuser-invocable: true\n${verBlock}---\n\n${cleanBody}`;
}

function loadRegistry() {
  const regPath = getRegistryPath();
  try {
    if (fs.existsSync(regPath)) {
      const data = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      return {
        disabled: data && typeof data.disabled === 'object' ? data.disabled : {}
      };
    }
  } catch {}
  return { disabled: {} };
}

function saveRegistry(registry) {
  const regPath = getRegistryPath();
  fs.mkdirSync(path.dirname(regPath), { recursive: true });
  fs.writeFileSync(regPath, JSON.stringify({ disabled: registry.disabled || {} }, null, 2), 'utf8');
}

function isSkillDirectory(dirPath, entry) {
  try {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) return fs.existsSync(path.join(full, 'SKILL.md'));
    if (entry.isSymbolicLink()) {
      return fs.statSync(full).isDirectory() && fs.existsSync(path.join(full, 'SKILL.md'));
    }
  } catch {}
  return false;
}

function syncCodexAgentsRules() {
  const paths = getTargetPaths();
  const codexRulesPath = path.join(getHomeDir(), '.codex', 'AGENTS_RULES.md');
  const codexSkillsDir = paths.codex;
  if (!fs.existsSync(codexSkillsDir)) {
    if (fs.existsSync(codexRulesPath)) {
      fs.rmSync(codexRulesPath, { force: true });
    }
    return;
  }

  const sections = [];
  const commandLabels = [];
  const titles = {
    todo: '## 1. /todo (Feature Pipeline)',
    fix: '## 2. /fix (Bug Fixing Loop)',
    planning: '## 3. /planning (Deep Architecture)',
    ask: '## 4. /ask (Multi-Perspective Technical Consultation)'
  };

  for (const id of CORE_SKILL_IDS) {
    const skillFile = path.join(codexSkillsDir, id, 'SKILL.md');
    if (fs.existsSync(skillFile)) {
      sections.push(`${titles[id]}\n${fs.readFileSync(skillFile, 'utf8')}`);
      commandLabels.push(`/${id}`);
    }
  }

  const flowSkillFile = path.join(codexSkillsDir, 'flow', 'SKILL.md');
  if (fs.existsSync(flowSkillFile)) {
    const flowPrecedenceNote =
      '> **Ưu tiên điều phối `/flow`:** Khi người dùng gọi `/flow <tên-flow>` (có hoặc không có `--auto`), ' +
      'hãy đọc và tuân thủ tuyệt đối file `~/.codex/skills/flow/flows/<tên-flow>.md` cùng quy tắc `[FLOW_STATE: ...]`, ' +
      'resume và chạy liền mạch của `/flow`; không trộn lẫn với quy tắc của mục `/todo` cũ phía trên.';
    sections.push(`## 5. /flow (Multi-Flow Orchestrator)\n${flowPrecedenceNote}\n\n${fs.readFileSync(flowSkillFile, 'utf8')}`);
    commandLabels.push('/flow');
  }

  if (sections.length > 0) {
    fs.mkdirSync(path.dirname(codexRulesPath), { recursive: true });
    const headerList = commandLabels.length > 0 ? commandLabels.join(', ') : '/todo, /fix, /planning, /ask';
    const content = `# BRAKTHROONAM ROUTER AGENT COMMAND RULES (${headerList})\n\n${sections.join('\n\n')}\n`;
    fs.writeFileSync(codexRulesPath, content, 'utf8');
  } else if (fs.existsSync(codexRulesPath)) {
    fs.rmSync(codexRulesPath, { force: true });
  }
}

function writeSkillsToDirectory(baseDir, templates) {
  fs.mkdirSync(baseDir, { recursive: true });
  for (const [skillName, content] of Object.entries(templates)) {
    const dir = path.join(baseDir, skillName);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
  }
}

// Synchronize core router skills to a specific platform target on-demand
function syncSkills(target = 'antigravity', rolesInput = null) {
  const templates = generateSkillsTemplates(rolesInput);
  const targetsMeta = getAgentTargetsMeta();
  const registry = loadRegistry();
  let registryChanged = false;
  const results = {};

  const syncTarget = (key) => {
    const meta = targetsMeta[key];
    if (!meta) return null;
    writeSkillsToDirectory(meta.path, templates);

    for (const id of CORE_SKILL_IDS) {
      if (registry.disabled[id]) {
        delete registry.disabled[id];
        registryChanged = true;
      }
      const backupDir = path.join(getDisabledSkillsDir(), id);
      if (fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
    }

    if (key === 'codex') {
      syncCodexAgentsRules();
    }

    return {
      target: key,
      name: meta.name,
      path: meta.path,
      syncedSkills: Object.keys(templates),
      timestamp: new Date().toISOString()
    };
  };

  if (target === 'all') {
    for (const key of Object.keys(targetsMeta)) {
      results[key] = syncTarget(key);
    }
  } else if (targetsMeta[target]) {
    results[target] = syncTarget(target);
  } else {
    results.antigravity = syncTarget('antigravity');
  }

  if (registryChanged) {
    saveRegistry(registry);
  }

  return {
    success: true,
    results
  };
}

// Backward compatible signature
function syncAllGlobalSkills(rolesInput = null) {
  return syncSkills('antigravity', rolesInput);
}

// Get comprehensive status of all agent targets
function getGlobalSkillsStatus() {
  const targetsMeta = getAgentTargetsMeta();
  const targets = {};
  for (const [key, meta] of Object.entries(targetsMeta)) {
    const isDetected = meta.checkDirs.some(d => fs.existsSync(d));
    let installedSkillsCount = 0;
    if (fs.existsSync(meta.path)) {
      try {
        const entries = fs.readdirSync(meta.path, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith('.') || entry.name.startsWith('_') || RESERVED_SKILL_IDS.has(entry.name)) continue;
          if (isSkillDirectory(meta.path, entry)) installedSkillsCount++;
        }
      } catch {}
    }
    const skillSample = path.join(meta.path, 'todo', 'SKILL.md');
    const isCoreInstalled = fs.existsSync(skillSample);

    targets[key] = {
      id: key,
      name: meta.name,
      shortName: meta.shortName,
      description: meta.description,
      path: meta.path,
      displayPath: meta.displayPath,
      icon: meta.icon,
      detected: isDetected,
      installed: isCoreInstalled,
      installedCount: installedSkillsCount,
      skills: CORE_SKILL_IDS,
      lastSync: isCoreInstalled ? fs.statSync(skillSample).mtimeMs : null
    };
  }

  return {
    targets,
    legacy: {
      globalSkillsDir: targetsMeta.antigravity.path,
      isInstalled: targets.antigravity.installed
    }
  };
}

function listAllGlobalSkills() {
  const targetsMeta = getAgentTargetsMeta();
  const targetKeys = Object.keys(targetsMeta);
  const disabledDir = getDisabledSkillsDir();
  const registry = loadRegistry();
  const coreTemplates = generateSkillsTemplates(loadRoles());
  const coreHashes = {};
  for (const coreId of CORE_SKILL_IDS) {
    coreHashes[coreId] = hashContent(coreTemplates[coreId]);
  }

  const skillsMap = new Map();

  const ensureRecord = (id) => {
    if (!skillsMap.has(id)) {
      skillsMap.set(id, {
        id,
        name: id,
        description: '',
        version: '',
        isCore: CORE_SKILL_IDS.includes(id),
        status: 'active',
        installedTargets: Object.fromEntries(targetKeys.map(k => [k, false])),
        targetVersions: {},
        targetHashes: {},
        hasUpdate: false,
        hasDrift: false,
        updatedAt: 0,
        _sourcePriority: 99
      });
    }
    return skillsMap.get(id);
  };

  // Scan active app directories (priority order: antigravity -> claude -> codex)
  targetKeys.forEach((targetKey, priorityIdx) => {
    const dirPath = targetsMeta[targetKey].path;
    if (!fs.existsSync(dirPath)) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.startsWith('_') || RESERVED_SKILL_IDS.has(entry.name)) continue;
      if (!isSkillDirectory(dirPath, entry)) continue;

      const id = entry.name;
      const skillFile = path.join(dirPath, id, 'SKILL.md');
      try {
        const raw = fs.readFileSync(skillFile, 'utf8');
        const stat = fs.statSync(skillFile);
        const parsed = parseSkillMarkdown(raw, id);
        const rec = ensureRecord(id);

        rec.installedTargets[targetKey] = true;
        rec.targetVersions[targetKey] = parsed.version || null;
        rec.targetHashes[targetKey] = hashContent(raw);
        if (stat.mtimeMs > rec.updatedAt) rec.updatedAt = stat.mtimeMs;

        if (priorityIdx < rec._sourcePriority) {
          rec.name = parsed.name || id;
          rec.description = parsed.description || '';
          rec.version = parsed.version || '';
          rec._sourcePriority = priorityIdx;
        }
      } catch {}
    }
  });

  // Scan disabled archive directory
  if (fs.existsSync(disabledDir)) {
    let entries = [];
    try {
      entries = fs.readdirSync(disabledDir, { withFileTypes: true });
    } catch {}
    for (const entry of entries) {
      if (entry.name.startsWith('.') || RESERVED_SKILL_IDS.has(entry.name)) continue;
      if (!isSkillDirectory(disabledDir, entry)) continue;

      const id = entry.name;
      const skillFile = path.join(disabledDir, id, 'SKILL.md');
      try {
        const raw = fs.readFileSync(skillFile, 'utf8');
        const stat = fs.statSync(skillFile);
        const parsed = parseSkillMarkdown(raw, id);
        const rec = ensureRecord(id);
        const hasAnyActive = targetKeys.some(k => rec.installedTargets[k]);
        if (!hasAnyActive) {
          rec.status = 'disabled';
          rec.name = parsed.name || id;
          rec.description = parsed.description || '';
          rec.version = parsed.version || '';
          rec.previouslyInstalledTargets = registry.disabled[id]?.previouslyInstalledTargets || ['antigravity'];
        }
        if (stat.mtimeMs > rec.updatedAt) rec.updatedAt = stat.mtimeMs;
      } catch {}
    }
  }

  const skills = Array.from(skillsMap.values()).map((rec) => {
    const activeHashes = targetKeys
      .filter(k => rec.installedTargets[k])
      .map(k => rec.targetHashes[k])
      .filter(Boolean);

    const uniqueActiveHashes = new Set(activeHashes);
    const hasDrift = uniqueActiveHashes.size > 1;
    let hasUpdate = false;
    if (rec.isCore && rec.status === 'active') {
      hasUpdate = activeHashes.some(h => h !== coreHashes[rec.id]);
    }

    const installedCount = targetKeys.filter(k => rec.installedTargets[k]).length;
    return {
      id: rec.id,
      name: rec.name,
      description: rec.description,
      version: rec.version,
      isCore: rec.isCore,
      status: rec.status,
      installedTargets: rec.installedTargets,
      installedCount,
      targetVersions: rec.targetVersions,
      previouslyInstalledTargets: rec.previouslyInstalledTargets || [],
      hasUpdate,
      hasDrift,
      updatedAt: rec.updatedAt || null
    };
  });

  skills.sort((a, b) => {
    if (a.isCore !== b.isCore) return a.isCore ? -1 : 1;
    if (a.isCore && b.isCore) {
      return CORE_SKILL_IDS.indexOf(a.id) - CORE_SKILL_IDS.indexOf(b.id);
    }
    return a.id.localeCompare(b.id);
  });

  const statusPayload = getGlobalSkillsStatus();
  const summary = {
    total: skills.length,
    active: skills.filter(s => s.status === 'active').length,
    disabled: skills.filter(s => s.status === 'disabled').length,
    coreCount: skills.filter(s => s.isCore).length,
    customCount: skills.filter(s => !s.isCore).length,
    needsUpgradeCount: skills.filter(s => s.hasUpdate || s.hasDrift).length,
    syncedByTarget: {
      antigravity: skills.filter(s => s.installedTargets.antigravity).length,
      codex: skills.filter(s => s.installedTargets.codex).length,
      claude: skills.filter(s => s.installedTargets.claude).length
    }
  };

  return {
    summary,
    targets: statusPayload.targets,
    skills
  };
}

function locateSkillSource(skillId) {
  const cleanId = assertValidSkillId(skillId);
  const paths = getTargetPaths();
  const order = ['antigravity', 'claude', 'codex'];
  for (const key of order) {
    const dir = resolveSkillDir(paths[key], cleanId);
    const md = path.join(dir, 'SKILL.md');
    if (fs.existsSync(md)) {
      return { sourceType: 'active', target: key, dir, skillFile: md };
    }
  }
  const disabledDir = resolveSkillDir(getDisabledSkillsDir(), cleanId);
  const disabledMd = path.join(disabledDir, 'SKILL.md');
  if (fs.existsSync(disabledMd)) {
    return { sourceType: 'disabled', target: null, dir: disabledDir, skillFile: disabledMd };
  }
  return null;
}

function getSkillDetail(skillId) {
  const cleanId = assertValidSkillId(skillId);
  const listResult = listAllGlobalSkills();
  const item = listResult.skills.find(s => s.id === cleanId);
  const src = locateSkillSource(cleanId);
  if (!item || !src) {
    throw createSkillError(404, `Không tìm thấy skill "${cleanId}"`);
  }

  const raw = fs.readFileSync(src.skillFile, 'utf8');
  const parsed = parseSkillMarkdown(raw, cleanId);
  const coreTemplates = item.isCore ? generateSkillsTemplates(loadRoles()) : null;

  return {
    ...item,
    body: parsed.body,
    content: parsed.raw,
    sourceLocation: src.skillFile,
    latestCoreTemplate: coreTemplates ? coreTemplates[cleanId] : null
  };
}

function createGlobalSkill({ id, name, description = '', version = '1.0.0', content, body, targets = ['antigravity'] }) {
  const cleanId = assertValidSkillId(id);
  const existing = locateSkillSource(cleanId);
  if (existing) {
    throw createSkillError(409, `Skill "${cleanId}" đã tồn tại trong hệ thống`);
  }

  const paths = getTargetPaths();
  const selectedTargets = Array.isArray(targets) && targets.length > 0
    ? targets.filter(t => Boolean(paths[t]))
    : ['antigravity'];

  if (selectedTargets.length === 0) {
    throw createSkillError(400, 'Phải chọn ít nhất một ứng dụng hợp lệ để cài đặt skill');
  }

  const markdown = buildSkillMarkdown({
    id: cleanId,
    name: name || cleanId,
    description,
    version,
    body,
    rawContent: content
  });

  for (const targetKey of selectedTargets) {
    const destDir = resolveSkillDir(paths[targetKey], cleanId);
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, 'SKILL.md'), markdown, 'utf8');
  }

  if (selectedTargets.includes('codex') && CORE_SKILL_IDS.includes(cleanId)) {
    syncCodexAgentsRules();
  }

  return getSkillDetail(cleanId);
}

function updateOrUpgradeGlobalSkill(skillId, { name, description, version, content, body, syncToInstalledApps = true }) {
  const cleanId = assertValidSkillId(skillId);
  const src = locateSkillSource(cleanId);
  if (!src) {
    throw createSkillError(404, `Không tìm thấy skill "${cleanId}"`);
  }

  const existingRaw = fs.readFileSync(src.skillFile, 'utf8');
  const existingParsed = parseSkillMarkdown(existingRaw, cleanId);

  const markdown = buildSkillMarkdown({
    id: cleanId,
    name: name !== undefined ? name : existingParsed.name,
    description: description !== undefined ? description : existingParsed.description,
    version: version !== undefined ? version : existingParsed.version,
    body,
    rawContent: content !== undefined ? content : existingRaw
  });

  const paths = getTargetPaths();
  let updatedCount = 0;

  if (src.sourceType === 'disabled') {
    fs.writeFileSync(src.skillFile, markdown, 'utf8');
    updatedCount = 1;
  } else {
    const installedTargets = Object.keys(paths).filter((k) => {
      const targetFile = path.join(resolveSkillDir(paths[k], cleanId), 'SKILL.md');
      return fs.existsSync(targetFile);
    });

    const targetsToWrite = syncToInstalledApps
      ? installedTargets
      : [src.target || installedTargets[0] || 'antigravity'];

    for (const key of targetsToWrite) {
      const destDir = resolveSkillDir(paths[key], cleanId);
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(path.join(destDir, 'SKILL.md'), markdown, 'utf8');
      updatedCount++;
    }
  }

  if (CORE_SKILL_IDS.includes(cleanId)) {
    syncCodexAgentsRules();
  }

  return {
    success: true,
    updatedTargets: updatedCount,
    skill: getSkillDetail(cleanId)
  };
}

function upgradeCoreOrSyncSkill(skillId) {
  const cleanId = assertValidSkillId(skillId);
  const paths = getTargetPaths();
  const isCore = CORE_SKILL_IDS.includes(cleanId);

  if (isCore) {
    const templates = generateSkillsTemplates(loadRoles());
    const latestContent = templates[cleanId];
    const installedTargets = Object.keys(paths).filter(k => fs.existsSync(path.join(resolveSkillDir(paths[k], cleanId), 'SKILL.md')));

    if (installedTargets.length > 0) {
      for (const key of installedTargets) {
        const destDir = resolveSkillDir(paths[key], cleanId);
        fs.mkdirSync(destDir, { recursive: true });
        fs.writeFileSync(path.join(destDir, 'SKILL.md'), latestContent, 'utf8');
      }
      if (installedTargets.includes('codex')) syncCodexAgentsRules();
    } else {
      const disabledDir = resolveSkillDir(getDisabledSkillsDir(), cleanId);
      if (fs.existsSync(disabledDir)) {
        fs.writeFileSync(path.join(disabledDir, 'SKILL.md'), latestContent, 'utf8');
      } else {
        const destDir = resolveSkillDir(paths.antigravity, cleanId);
        fs.mkdirSync(destDir, { recursive: true });
        fs.writeFileSync(path.join(destDir, 'SKILL.md'), latestContent, 'utf8');
      }
    }

    return {
      success: true,
      message: `Đã nâng cấp skill lõi "/${cleanId}" theo cấu hình Router mới nhất!`,
      skill: getSkillDetail(cleanId)
    };
  }

  // Non-core skill: pick newest copy among installed targets and sync to all installed targets
  let newest = null;
  const installedTargets = [];
  for (const key of Object.keys(paths)) {
    const dir = resolveSkillDir(paths[key], cleanId);
    const md = path.join(dir, 'SKILL.md');
    if (fs.existsSync(md)) {
      installedTargets.push(key);
      const mtimeMs = fs.statSync(md).mtimeMs;
      if (!newest || mtimeMs > newest.mtimeMs) {
        newest = { key, dir, mtimeMs };
      }
    }
  }

  if (!newest) {
    throw createSkillError(400, `Skill "${cleanId}" hiện đang tắt hoặc chưa được cài ở ứng dụng nào.`);
  }

  for (const key of installedTargets) {
    if (key === newest.key) continue;
    const destDir = resolveSkillDir(paths[key], cleanId);
    fs.cpSync(newest.dir, destDir, { recursive: true, force: true });
  }

  return {
    success: true,
    message: `Đã đồng bộ phiên bản mới nhất của "${cleanId}" từ ${newest.key} sang toàn bộ app đang cài.`,
    skill: getSkillDetail(cleanId)
  };
}

function toggleGlobalSkill(skillId, enabled) {
  const cleanId = assertValidSkillId(skillId);
  const paths = getTargetPaths();
  const disabledRoot = getDisabledSkillsDir();
  const disabledDir = resolveSkillDir(disabledRoot, cleanId);
  const registry = loadRegistry();

  const installedTargets = Object.keys(paths).filter(k => fs.existsSync(path.join(resolveSkillDir(paths[k], cleanId), 'SKILL.md')));
  const currentlyEnabled = installedTargets.length > 0;
  const nextEnabled = enabled !== undefined ? Boolean(enabled) : !currentlyEnabled;

  if (!nextEnabled) {
    if (!currentlyEnabled && fs.existsSync(path.join(disabledDir, 'SKILL.md'))) {
      return { success: true, status: 'disabled', skill: getSkillDetail(cleanId) };
    }
    const src = locateSkillSource(cleanId);
    if (!src) {
      throw createSkillError(404, `Không tìm thấy skill "${cleanId}"`);
    }
    fs.mkdirSync(disabledRoot, { recursive: true });
    if (src.dir !== disabledDir) {
      fs.cpSync(src.dir, disabledDir, { recursive: true, force: true });
    }
    registry.disabled[cleanId] = {
      disabledAt: new Date().toISOString(),
      previouslyInstalledTargets: installedTargets.length > 0 ? installedTargets : ['antigravity']
    };
    saveRegistry(registry);

    for (const key of installedTargets) {
      fs.rmSync(resolveSkillDir(paths[key], cleanId), { recursive: true, force: true });
    }
    if (CORE_SKILL_IDS.includes(cleanId) && installedTargets.includes('codex')) {
      syncCodexAgentsRules();
    }
    return {
      success: true,
      status: 'disabled',
      message: `Đã tắt skill "${cleanId}" (bản gốc vẫn được lưu an toàn để bật lại sau).`,
      skill: getSkillDetail(cleanId)
    };
  }

  // Enable / restore
  if (currentlyEnabled) {
    if (registry.disabled[cleanId]) {
      delete registry.disabled[cleanId];
      saveRegistry(registry);
    }
    if (fs.existsSync(disabledDir)) {
      fs.rmSync(disabledDir, { recursive: true, force: true });
    }
    return { success: true, status: 'active', skill: getSkillDetail(cleanId) };
  }

  if (!fs.existsSync(path.join(disabledDir, 'SKILL.md'))) {
    throw createSkillError(404, `Không tìm thấy bản lưu của skill "${cleanId}" để bật lại`);
  }

  const prevTargets = registry.disabled[cleanId]?.previouslyInstalledTargets;
  const restoreTargets = Array.isArray(prevTargets) && prevTargets.length > 0
    ? prevTargets.filter(t => Boolean(paths[t]))
    : ['antigravity'];

  for (const key of restoreTargets) {
    const destDir = resolveSkillDir(paths[key], cleanId);
    fs.cpSync(disabledDir, destDir, { recursive: true, force: true });
  }

  fs.rmSync(disabledDir, { recursive: true, force: true });
  if (registry.disabled[cleanId]) {
    delete registry.disabled[cleanId];
    saveRegistry(registry);
  }

  if (CORE_SKILL_IDS.includes(cleanId) && restoreTargets.includes('codex')) {
    syncCodexAgentsRules();
  }

  return {
    success: true,
    status: 'active',
    message: `Đã bật lại skill "${cleanId}" cho ${restoreTargets.join(', ')}.`,
    skill: getSkillDetail(cleanId)
  };
}

function syncSingleSkill(skillId, target = 'antigravity', action = 'install') {
  const cleanId = assertValidSkillId(skillId);
  const paths = getTargetPaths();
  const targetsMeta = getAgentTargetsMeta();
  const targetKeys = target === 'all' ? Object.keys(paths) : [target];

  for (const key of targetKeys) {
    if (!paths[key]) {
      throw createSkillError(400, `Ứng dụng đích "${key}" chưa có mapping thư mục global`);
    }
  }

  if (action === 'uninstall') {
    const currentlyInstalled = Object.keys(paths).filter(k => fs.existsSync(path.join(resolveSkillDir(paths[k], cleanId), 'SKILL.md')));
    const remainingAfter = currentlyInstalled.filter(k => !targetKeys.includes(k));

    if (currentlyInstalled.length > 0 && remainingAfter.length === 0) {
      // Last active app toggled off -> safely archive into disabled-skills instead of losing data
      return toggleGlobalSkill(cleanId, false);
    }

    for (const key of targetKeys) {
      const destDir = resolveSkillDir(paths[key], cleanId);
      if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
      }
    }

    if (CORE_SKILL_IDS.includes(cleanId) && targetKeys.includes('codex')) {
      syncCodexAgentsRules();
    }

    const targetLabel = target === 'all' ? 'tất cả ứng dụng' : (targetsMeta[target]?.shortName || target);
    return {
      success: true,
      action: 'uninstall',
      message: `Đã gỡ skill "${cleanId}" khỏi ${targetLabel}.`,
      skill: getSkillDetail(cleanId)
    };
  }

  // Install / sync into target app(s)
  let src = locateSkillSource(cleanId);
  const isCore = CORE_SKILL_IDS.includes(cleanId);

  if (!src && !isCore) {
    throw createSkillError(404, `Không tìm thấy mã nguồn skill "${cleanId}" để cài đặt`);
  }

  const coreContent = isCore ? generateSkillsTemplates(loadRoles())[cleanId] : null;
  for (const key of targetKeys) {
    const destDir = resolveSkillDir(paths[key], cleanId);
    if (src && src.dir !== destDir) {
      fs.cpSync(src.dir, destDir, { recursive: true, force: true });
    } else if (!src && coreContent) {
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(path.join(destDir, 'SKILL.md'), coreContent, 'utf8');
    }
  }

  // If it was previously disabled, mark active and clean backup
  const registry = loadRegistry();
  if (registry.disabled[cleanId]) {
    delete registry.disabled[cleanId];
    saveRegistry(registry);
  }
  const disabledDir = resolveSkillDir(getDisabledSkillsDir(), cleanId);
  if (fs.existsSync(disabledDir)) {
    fs.rmSync(disabledDir, { recursive: true, force: true });
  }

  if (isCore && targetKeys.includes('codex')) {
    syncCodexAgentsRules();
  }

  const targetLabel = target === 'all' ? 'tất cả ứng dụng' : (targetsMeta[target]?.shortName || target);
  return {
    success: true,
    action: 'install',
    message: `Đã cài đặt / đồng bộ skill "${cleanId}" sang ${targetLabel}!`,
    skill: getSkillDetail(cleanId)
  };
}

function deleteGlobalSkill(skillId) {
  const cleanId = assertValidSkillId(skillId);
  const paths = getTargetPaths();
  const disabledDir = resolveSkillDir(getDisabledSkillsDir(), cleanId);
  const registry = loadRegistry();

  let foundAny = false;
  for (const key of Object.keys(paths)) {
    const dir = resolveSkillDir(paths[key], cleanId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      foundAny = true;
    }
  }
  if (fs.existsSync(disabledDir)) {
    fs.rmSync(disabledDir, { recursive: true, force: true });
    foundAny = true;
  }
  if (registry.disabled[cleanId]) {
    delete registry.disabled[cleanId];
    saveRegistry(registry);
    foundAny = true;
  }

  if (!foundAny) {
    throw createSkillError(404, `Không tìm thấy skill "${cleanId}" để xóa`);
  }

  if (CORE_SKILL_IDS.includes(cleanId)) {
    syncCodexAgentsRules();
  }

  return {
    success: true,
    deletedId: cleanId,
    message: `Đã xóa vĩnh viễn skill "${cleanId}" khỏi hệ thống.`
  };
}

function syncAllSkillsToTarget(target = 'antigravity', skillIds = null) {
  const paths = getTargetPaths();
  const targetsMeta = getAgentTargetsMeta();
  const targetKeys = target === 'all' ? Object.keys(paths) : [target];

  for (const key of targetKeys) {
    if (!paths[key]) {
      throw createSkillError(400, `Ứng dụng đích "${key}" chưa có mapping thư mục global`);
    }
  }

  let idsToSync = [];
  if (Array.isArray(skillIds) && skillIds.length > 0) {
    idsToSync = skillIds.map((id) => assertValidSkillId(id));
  } else {
    const catalog = listAllGlobalSkills();
    idsToSync = catalog.skills.filter((s) => s.status === 'active').map((s) => s.id);
  }

  const coreTemplates = generateSkillsTemplates(loadRoles());
  const registry = loadRegistry();
  let registryChanged = false;
  const syncedIds = [];
  const skippedIds = [];

  for (const cleanId of idsToSync) {
    const src = locateSkillSource(cleanId);
    const isCore = CORE_SKILL_IDS.includes(cleanId);

    if (!src && !isCore) {
      skippedIds.push(cleanId);
      continue;
    }

    for (const key of targetKeys) {
      const destDir = resolveSkillDir(paths[key], cleanId);
      if (src && src.dir !== destDir) {
        fs.cpSync(src.dir, destDir, { recursive: true, force: true });
      } else if (!src && isCore) {
        fs.mkdirSync(destDir, { recursive: true });
        fs.writeFileSync(path.join(destDir, 'SKILL.md'), coreTemplates[cleanId], 'utf8');
      }
    }

    if (registry.disabled[cleanId]) {
      delete registry.disabled[cleanId];
      registryChanged = true;
    }
    const disabledDir = resolveSkillDir(getDisabledSkillsDir(), cleanId);
    if (fs.existsSync(disabledDir)) {
      fs.rmSync(disabledDir, { recursive: true, force: true });
    }
    syncedIds.push(cleanId);
  }

  if (registryChanged) {
    saveRegistry(registry);
  }
  if (targetKeys.includes('codex')) {
    syncCodexAgentsRules();
  }

  const targetLabel = target === 'all' ? 'tất cả ứng dụng' : (targetsMeta[target]?.shortName || target);
  return {
    success: true,
    target,
    syncedCount: syncedIds.length,
    syncedIds,
    skippedIds,
    message: `Đã đồng bộ ${syncedIds.length} Global Skills sang ${targetLabel} thành công!`
  };
}

// Persist roles config to combos.json and re-sync only already-installed skill targets
function saveRolesAndSyncSkills(rolesInput) {
  const normalizedRoles = normalizeRolesConfig(rolesInput);
  const rolesFile = getAgentRolesPath();
  fs.mkdirSync(path.dirname(rolesFile), { recursive: true });
  fs.writeFileSync(rolesFile, JSON.stringify(normalizedRoles, null, 2), 'utf8');

  const currentStatus = getGlobalSkillsStatus();
  if (currentStatus && currentStatus.targets) {
    for (const [key, target] of Object.entries(currentStatus.targets)) {
      if (target.installed) {
        syncSkills(key, normalizedRoles);
      }
    }
  }
  return normalizedRoles;
}

// Empty startup hook - pure startup mode (No unsolicited file writes)
function initGlobalSkillsOnStartup() {
  // PURE STARTUP: We intentionally do NOT auto-write skills to the filesystem on server boot.
  // This guarantees zero filesystem pollution on clean machines/VMs.
  // Skills are installed on-demand when the user chooses to sync via the Web Dashboard.
}

module.exports = {
  CORE_SKILL_IDS,
  GLOBAL_SKILLS_DIR,
  AGENT_ROLES_PATH,
  TARGET_PATHS,
  AGENT_TARGETS_META,
  getHomeDir,
  getTargetPaths,
  getAgentRolesPath,
  getAgentTargetsMeta,
  getDisabledSkillsDir,
  getDefaultRolesAndPolicy,
  normalizeRolesConfig,
  loadRoles,
  saveRolesAndSyncSkills,
  parseSkillMarkdown,
  buildSkillMarkdown,
  syncSkills,
  syncCodexAgentsRules,
  syncAllGlobalSkills,
  getGlobalSkillsStatus,
  listAllGlobalSkills,
  getSkillDetail,
  createGlobalSkill,
  updateOrUpgradeGlobalSkill,
  upgradeCoreOrSyncSkill,
  toggleGlobalSkill,
  syncSingleSkill,
  syncAllSkillsToTarget,
  deleteGlobalSkill,
  initGlobalSkillsOnStartup
};
