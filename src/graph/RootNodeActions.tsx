import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {theme} from '../theme';

/** What the controls around the item a tree is for can change. */
export type RootNodeActionProps = {
  amount: number;
  onAmountChange: (amount: number) => void;
  onChangeRecipe: () => void;
  onAddUsedBy: () => void;
};

export const ROOT_AMOUNT_STEPPER_HEIGHT = 86;

export function RootAmountStepper({
  amount,
  onAmountChange,
}: Pick<RootNodeActionProps, 'amount' | 'onAmountChange'>) {
  const [amountText, setAmountText] = useState(String(amount));
  useEffect(() => setAmountText(String(amount)), [amount]);
  const adjustAmount = (direction: -1 | 1) => {
    onAmountChange(amount + direction);
  };
  const updateAmountText = (value: string) => {
    setAmountText(value);
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 1) onAmountChange(parsed);
  };

  return (
    <View style={styles.rootNodeAmountRail}>
      <TouchableOpacity
        {...signalTarget('graph.root-actions.amount.increase')}
        accessibilityRole="button"
        accessibilityLabel="Increase requested amount"
        style={[styles.rootNodeStepButton, styles.rootNodeIncreaseButton]}
        onPress={() => adjustAmount(1)}>
        <Text style={[styles.rootNodeStepText, styles.rootNodeIncreaseText]}>+</Text>
      </TouchableOpacity>
      <TextInput
        accessibilityLabel="Amount requested"
        style={styles.rootNodeAmountInput}
        value={amountText}
        onChangeText={updateAmountText}
        onBlur={() => setAmountText(String(amount))}
        keyboardType="number-pad"
        inputMode="numeric"
        selectTextOnFocus
      />
      <TouchableOpacity
        {...signalTarget('graph.root-actions.amount.decrease')}
        accessibilityRole="button"
        accessibilityLabel="Decrease requested amount"
        style={styles.rootNodeStepButton}
        onPress={() => adjustAmount(-1)}>
        <Text style={styles.rootNodeStepText}>−</Text>
      </TouchableOpacity>
    </View>
  );
}

export function RootActionButtons({
  onChangeRecipe,
  onAddUsedBy,
}: Pick<RootNodeActionProps, 'onChangeRecipe' | 'onAddUsedBy'>) {
  return (
    <View style={styles.rootNodeActionButtons}>
      <TouchableOpacity
        {...signalTarget('graph.root-actions.change-recipe')}
        accessibilityRole="button"
        style={styles.rootNodeSecondaryAction}
        onPress={onChangeRecipe}>
        <Text style={styles.rootNodeSecondaryActionText}>Change recipe</Text>
      </TouchableOpacity>
      <TouchableOpacity
        {...signalTarget('graph.root-actions.add-used-by')}
        accessibilityRole="button"
        style={styles.rootNodePrimaryAction}
        onPress={onAddUsedBy}>
        <Text style={styles.rootNodePrimaryActionText}>Add used by</Text>
      </TouchableOpacity>
    </View>
  );
}

export function AttachedRootActions({
  actions,
  nodeX,
  nodeY,
  nodeWidth,
  nodeHeight,
  buttonWidth,
}: {
  actions: RootNodeActionProps;
  nodeX: number;
  nodeY: number;
  nodeWidth: number;
  nodeHeight: number;
  buttonWidth: number;
}) {
  const wrapperLeft = nodeX - (buttonWidth - nodeWidth) / 2;
  const nodeLeft = (buttonWidth - nodeWidth) / 2;
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.attachedRootActions,
        {
          left: wrapperLeft,
          top: nodeY,
          width: Math.max(buttonWidth, nodeLeft + nodeWidth + 40),
          height: nodeHeight + 62,
        },
      ]}>
      <View
        style={[
          styles.attachedRootStepper,
          {
            left: nodeLeft + nodeWidth + 6,
            top: Math.max(0, (nodeHeight - ROOT_AMOUNT_STEPPER_HEIGHT) / 2),
          },
        ]}>
        <RootAmountStepper {...actions} />
      </View>
      <View
        style={[
          styles.attachedRootButtons,
          {left: 0, top: nodeHeight + 24, width: buttonWidth},
        ]}>
        <RootActionButtons {...actions} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  attachedRootActions: {
    position: 'absolute',
    zIndex: 12,
  },
  attachedRootStepper: {
    position: 'absolute',
  },
  attachedRootButtons: {
    position: 'absolute',
  },
  rootNodeAmountRail: {
    width: 34,
    alignItems: 'center',
    gap: 4,
  },
  rootNodeStepButton: {
    width: 34,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.panelAlt,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 6,
  },
  rootNodeStepText: {color: theme.radialRoot, fontSize: 17, fontWeight: '700'},
  rootNodeIncreaseButton: {
    backgroundColor: theme.radialRoot,
    borderColor: theme.radialRoot,
  },
  rootNodeIncreaseText: {color: theme.onAccent},
  rootNodeAmountInput: {
    width: 34,
    height: 26,
    backgroundColor: theme.well,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 7,
    color: theme.text,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 0,
    paddingVertical: 0,
    textAlign: 'center',
  },
  rootNodeActionButtons: {flex: 1, flexDirection: 'row', gap: 6},
  rootNodeSecondaryAction: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: theme.borderLight,
    borderWidth: 1,
    borderRadius: 6,
  },
  rootNodeSecondaryActionText: {color: theme.text, fontSize: 9, fontWeight: '800'},
  rootNodePrimaryAction: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.radialRoot,
    borderRadius: 6,
  },
  rootNodePrimaryActionText: {color: theme.onAccent, fontSize: 9, fontWeight: '800'},
});
