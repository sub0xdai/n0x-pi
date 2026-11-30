# Formal Verification & Neurosymbolic Guardrails Specification (pi.dev Harness)

## 1. Theoretical Foundation

Source: Benno, Centelles, Goel, Kiesl-Reiter, "zkARc: Succinctly Verifiable Proofs for Neurosymbolic Natural Language Formalization and Verification", arXiv:2611.10031 (ICME Labs, Imperial College London, AWS).

The zkARc framework couples neural language models with symbolic logic solvers inside succinct cryptographic proofs (ZKVMs).

* **Neurosymbolic Pipeline:** The LLM acts as an untrusted translator that converts natural language intent into structured, discrete tool calls. A deterministic reasoning engine then evaluates those calls against formal system policies.
* **Verifiable Execution:** Rather than trusting the agent, the host wraps policy evaluation in a Zero-Knowledge Virtual Machine (e.g., SP1 or RISC Zero). The verifier confirms that the input was translated accurately and that the action satisfies the formal policy without exposing private model weights, proprietary rules, or sensitive state data.

## 2. Formal System Invariants (Lean 4 Specification)

The harness enforces two primary mathematical properties across an execution trace before allowing host side effects:

```lean
-- System-Level Idempotence Specification
variable (System : Type)
variable (Action : Type)
variable (apply : System → Action → System)

structure StateAction (System : Type) (Action : Type) where
  s : System
  a : Action

abbrev Trace (System : Type) (Action : Type) := Nat → StateAction System Action

-- 1. Trace Validity: The system evolves strictly according to the apply function
def Valid (tr : Trace System Action) : Prop :=
  ∀ i : Nat, (tr (i + 1)).s = apply (tr i).s (tr i).a

-- 2. Idempotence: If action `a` was applied at step `i`, applying `a` at future step `j` is a no-op
def Idempotent (tr : Trace System Action) : Prop :=
  Valid System Action apply tr →
  ∀ i j : Nat, ∀ a : Action,
    j > i →
      (tr i).a = a →
        apply (tr j).s a = (tr j).s
```

## 3. Minimal Harness Requirements

### 3.1. State and Action Primitives
Complexity must live in strict data contracts rather than runtime orchestration bloat.
* **Deterministic State Snapshot (`System`):** Define a minimal, serializable representation of the target workspace (e.g., a map of watched file SHA-256 hashes, git tree status, or active service PIDs).
* **Discrete Action Enum (`Action`):** Prohibit raw, arbitrary shell string execution. Expose a closed set of strongly-typed tool calls (e.g., `WriteFile`, `ApplyPatch`, `EnsureService`) that map to predictable state transitions.
* **Virtual Transition Function (`apply`):** Implement a pure dry-run function (`apply(state, action) -> next_state`) that computes the expected post-action state hash before touching the host OS.

### 3.2. Append-Only Execution Trace
The harness maintains an immutable history of the current session to evaluate `Valid` and `Idempotent`.
* **Indexed Trace Log (`Trace`):** Record an append-only JSONLines (`.jsonl`) log or in-memory array of `{ step: number, preStateHash: string, action: Action, postStateHash: string, receipt?: string }`.
* **Trace Continuity Check (`Valid`):** Before step `i + 1` executes, hash the actual target environment and verify it equals `(tr i).s`. If an external process mutated the workspace outside the `apply` function, halt execution immediately.

### 3.3. Pre-Execution Invariant Gate
The interceptor hooks into the `pi.dev` tool router and evaluates proposed tool calls against the trace history prior to host execution.
* **Idempotence Filter (`Idempotent`):** When the LLM proposes action `a` at step `j`, scan the trace for any prior step `i < j` where `(tr i).a == a`.
  * Run the virtual `apply` function against the current state `(tr j).s`.
  * If `apply((tr j).s, a) == (tr j).s`, short-circuit host execution and return a cached no-op success response to the LLM.
  * If `apply((tr j).s, a) != (tr j).s`, reject the tool call as a state idempotence violation.
* **Decoupled Verifier Interface:** Expose a clean toggle (`Verifier.verify(trace, action)`). Use fast native Rust/TypeScript evaluation for local development loops, and toggle the ZKVM prover (SP1/RISC Zero) when cryptographic audit receipts are required.

### 3.4. Harness Feedback & Configuration
* **Deterministic Error Injection:** When the invariant gate blocks an action, return a structured tool error detailing the exact formal violation (e.g., `InvariantViolation: Action 'CreateDir(/tmp/build)' applied at step 2; re-application at step 5 mutates state`). This gives the LLM clear context to self-correct without entering an infinite retry loop.
* **Stateless Markdown Config:** Store system prompts, policy definitions, and tool schemas in version-controlled `.md` files alongside the source code rather than in a database.

## 4. Execution Architecture

```text
[ LLM Agent (pi.dev / Claude) ]
       │
       ▼ (1. Proposes typed Action `a` at step `j`)
[ Bun MCP Interceptor ] ◄─── Reads append-only `Trace` (.jsonl)
       │
       ▼ (2. Passes `Trace` + `Action` to Verifier)
[ Rust Guardrail / ZKVM ]
       ├── Checks `Valid`: Does current OS state match `(tr j).s`?
       ├── Checks `Idempotent`: If `a` in `Trace[0..j-1]`, does `apply((tr j).s, a) == (tr j).s`?
       └── Generates Cryptographic Receipt (Optional ZK Mode)
       │
       ▼ (3. Returns Verification Result)
[ Bun MCP Interceptor ]
       ├── If FALSE: Injects `InvariantViolation` error back to LLM
       └── If TRUE:  Executes `a` on host, appends `(next_state, a)` to `Trace`
```
