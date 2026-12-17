import { define_target } from '@/stillflow-new-compiler/00-00-shared/target'
import { control_flow_plugin, dynamic_elements_plugin, templates_plugin } from '@/stillflow-new-compiler/04-00-lowering/plugins'
import { dom_templates_codegen, dom_elements_codegen, control_flow_codegen } from '@/stillflow-new-compiler/05-00-codegen/plugins'

export const new_target_dom = define_target({
  name: 'dom',
  runtime_pkg: '@stillflow/engine',
  lowering: [templates_plugin, control_flow_plugin, dynamic_elements_plugin],
  codegen: [dom_templates_codegen, dom_elements_codegen, control_flow_codegen],
})
